import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const scene = (await readFile(new URL('shaders/webgpu/ray-scene.js', root), 'utf8')).replaceAll('\r\n', '\n');
const intersections = (await readFile(new URL('shaders/webgpu/ray-intersections.js', root), 'utf8')).replaceAll('\r\n', '\n');
function fn(source, name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, name);
  const brace = source.indexOf('{', start);
  let depth = 1, end = brace + 1;
  while (depth) { if (source[end] === '{') depth++; if (source[end] === '}') depth--; end++; }
  return source.slice(brace + 1, end - 1);
}
const full = fn(scene, 'intersectBox');
const distance = fn(intersections, 'intersectBoxDistance');
const f = Math.fround;
const bits = value => new Uint32Array(new Float32Array([value]).buffer)[0];
const fromBits = value => new Float32Array(new Uint32Array([value]).buffer)[0];

// Execute the ACTUAL two slab bodies, rather than a pair of handwritten mirrors.
// Local ro/rd are the common normalized-box-axis projection. Normal/material-only
// writes are discarded. F32 rounding occurs at each scalar subtraction/division.
// This CPU model propagates NaN through min/max; WGSL nonfinite behavior is not
// a portable acceptance domain, and no GPU equivalence/performance is claimed.
function compile(body, rich) {
  let code = body.slice(body.indexOf('  var tMin'));
  if (rich) code = code.slice(0, code.indexOf('  let selectedNormal')) + '\nreturn t;';
  code = code.replace(/^.*(?:var nLocal|var exitNormal|nLocal =|exitNormal =|hit\.t =).*\n/gm, '')
    .replaceAll('return hit;', 'return -1.0;')
    .replace(/select\(select\(lo\.z, lo\.y, axis == 1\), lo\.x, axis == 0\)/g, 'lo[axis]')
    .replace(/select\(select\(ld\.z, ld\.y, axis == 1\), ld\.x, axis == 0\)/g, 'ld[axis]')
    .replace(/select\(select\(h\.z, h\.y, axis == 1\), h\.x, axis == 0\)/g, 'h[axis]')
    .replaceAll('(-he - o) / d', 'divide(subtract(-he, o), d)')
    .replaceAll('( he - o) / d', 'divide(subtract(he, o), d)')
    .replace(/\b(?:var|let)\b/g, 'let')
    .replace(/(-?\d+\.\d*(?:e[+-]?\d+)?)/gi, 'f($1)');
  return new Function('lo', 'ld', 'h', 'f', 'subtract', 'divide', 'abs', 'min', 'max', 'select', code);
}
const fullSlab = compile(full, true), distanceSlab = compile(distance, false);
function run(program, origin, direction, half = [1, 1, 1]) {
  return program(origin.map(f), direction.map(f), half.map(f), f,
    (a,b) => f(a-b), (a,b) => f(a/b), Math.abs, Math.min, Math.max, (a,b,c) => c ? b : a);
}
function same(origin, direction, half) {
  const a = run(fullSlab, origin, direction, half), b = run(distanceSlab, origin, direction, half);
  assert.equal(bits(a), bits(b), JSON.stringify({ origin, direction, half, a, b }));
  return a;
}

test('actual box projections match before distance-only slab specialization', () => {
  const projection = body => body.slice(body.indexOf('  let c ='), body.indexOf('  var tMin')).trim();
  assert.equal(projection(full), projection(distance));
  assert.match(full, /if \(t1 > tMin\)/);
  assert.match(distance, /tMin = max\(tMin, t1\)/);
});

test('F32 signed zero, parallel slabs, inside/outside, tangent and equal-axis ties', () => {
  for (const zero of [0, -0]) {
    assert.equal(same([0,0,-3], [zero,zero,1]), 2);
    assert.equal(same([1,0,-3], [zero,zero,1]), 2);
    assert.equal(same([fromBits(bits(1)+1),0,-3], [zero,zero,1]), -1);
    assert.equal(same([0,0,0], [1,zero,zero]), 1);
    // Both retain the existing degenerate all-parallel sentinel, not a new policy.
    assert.equal(same([0,0,0], [zero,zero,zero]), f(1e20));
  }
  assert.equal(same([-2,0,-2], [1,0,1]), 1);
  assert.equal(same([-2,2,0], [1,-1,0]), 1);
  assert.equal(same([-2,0,0], [1,1,0]), 1); // tangent at an edge
  assert.equal(same([-2,0,0], [-1,0,0]), -1);
  assert.equal(same([0,0,0], [1,0,0], [0,1,1]), -1);
});

test('adjacent F32 parallel and hit thresholds and finite-extreme operands', () => {
  const threshold = bits(f(1e-5));
  for (const d of [fromBits(threshold-1), fromBits(threshold), fromBits(threshold+1)]) {
    for (const sign of [-1,1]) same([2,0,-3], [sign*d,0,1]);
  }
  const epsilon = bits(f(0.001));
  for (const h of [fromBits(epsilon-1), fromBits(epsilon), fromBits(epsilon+1)]) {
    const t = same([0,0,0], [1,0,0], [h,1,1]);
    assert.equal(t > 0, h > f(0.001));
  }
  for (const scale of [1e-30,1e-15,1,1e10,1e19,1e30,3.4e38]) {
    same([0,0,-scale], [0,0,1], [scale,scale,scale]);
    same([scale,scale,scale], [1,1,1], [scale,scale,scale]);
  }
});

test('deterministic finite local rays agree bitwise for distance and shadow intervals', () => {
  let state = 0x5bdee05b;
  const random = () => { state = (Math.imul(state,1664525)+1013904223) >>> 0; return state/2**32; };
  let hits=0, misses=0;
  for (let i=0; i<10000; i++) {
    const half = Array.from({length:3}, () => f(0.01+random()*4));
    const origin = Array.from({length:3}, () => f((random()-.5)*12));
    const direction = Array.from({length:3}, () => f((random()-.5)*2));
    const t = same(origin,direction,half);
    if (t>0) hits++; else misses++;
    const b=run(distanceSlab,origin,direction,half);
    for (const maximum of [0.01,1,10,1e20]) assert.equal(t>f(0.015)&&t<f(maximum-0.02),b>f(0.015)&&b<f(maximum-0.02));
  }
  assert.ok(hits>100 && misses>100);
});

test('nonfinite operands are outside admission: NaN return policies differ', () => {
  const origin=[NaN,0,0], direction=[1,0,0];
  assert.ok(Number.isNaN(run(fullSlab,origin,direction)));
  assert.equal(run(distanceSlab,origin,direction),-1);
  // These examples are observations under this CPU NaN model, not a WGSL promise.
  for (const value of [Infinity,-Infinity]) {
    assert.equal(run(fullSlab,[value,0,0],[1,0,0]),-1);
    assert.equal(run(distanceSlab,[value,0,0],[1,0,0]),-1);
  }
  const valid = (o,d,h) => [...o,...d,...h].every(Number.isFinite)
    && d.some(v=>v!==0) && h.every(v=>v>0);
  assert.equal(valid(origin,direction,[1,1,1]),false);
  assert.equal(valid([0,0,0],[Infinity,0,0],[1,1,1]),false);
  assert.equal(valid([0,0,0],[0,0,0],[1,1,1]),false);
});

test('only audited Boolean/distance shadow callers qualify; material trace retains full Hit', async () => {
  const eligible = {
    'ray-shadow-local.js': ['headlampShadowBlocked', 'headlampBoxVisibilityAnalytic'],
    'ray-shadow-directional.js': ['directionalShadow'],
    'ray-line-lights.js': ['lineLightSampleVisibility', 'boxLineLightVisibilityAnalytic'],
    'ray-shading.js': ['indirectSunVisibility'],
  };
  let calls=0;
  for (const [file, names] of Object.entries(eligible)) {
    const source = await readFile(new URL(`shaders/webgpu/${file}`, root), 'utf8');
    for (const name of names) {
      const body = fn(source,name);
      const matches = [...body.matchAll(/let (\w+) = intersectBox\([^;]+;/g)];
      assert.ok(matches.length>0,`${name}: audited box intersection missing`);
      for (const [,variable] of matches) {
        const reads = body.replace(new RegExp(`let ${variable} = intersectBox\\([^;]+;`, 'g'), '');
        const uses = [...reads.matchAll(new RegExp(`\\b${variable}\\b`, 'g'))];
        assert.ok(uses.length>0);
        for (const use of uses) assert.ok(reads.slice(use.index+variable.length).startsWith('.t'),`${name} requires non-distance Hit member`);
        calls++;
      }
    }
  }
  assert.equal(calls,8);
  const trace=fn(scene,'traceOpaqueSceneResult');
  assert.match(trace,/hit = boxHit/,'material/normal trace is ineligible for scalar replacement');
});
