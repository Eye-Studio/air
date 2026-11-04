import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { prepareBoxBoundCapture, boxBoundsExpand } from '../rhi/specular-box-bounds.mjs';

const f = Math.fround;
const add = (a, b) => a.map((v, i) => f(v + b[i]));
const sub = (a, b) => a.map((v, i) => f(v - b[i]));
const mul = (a, n) => a.map(v => f(v * n));
const dot = (a, b) => f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));
const len = a => f(Math.sqrt(dot(a, a)));
const normalize = a => mul(a, f(1 / len(a)));
function box({ center = [0, 0, 0], half = [1, 2, 3], axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } = {}) {
  const words = new Float32Array(24);
  words.set(center); words[3] = half[0]; words.set(axes[0], 4); words[7] = half[1];
  words.set(axes[1], 8); words[11] = half[2]; words.set(axes[2], 12);
  return words;
}
const center = b => Array.from(b.slice(0, 3));
const axes = b => [Array.from(b.slice(4, 7)), Array.from(b.slice(8, 11)), Array.from(b.slice(12, 15))];
function capture(boxes = [box()], count = boxes.length) {
  const bytes = new Uint8Array(3072), data = new DataView(bytes.buffer);
  boxes.forEach((b, i) => b.forEach((v, j) => data.setFloat32((i * 24 + j) * 4, v, true)));
  const uniforms = new Uint8Array(128); new DataView(uniforms.buffer).setFloat32(124, count, true);
  const resource = (id, bytes) => ({ id, descriptor: { kind: 'buffer', size: bytes.length, offset: 0 }, parts: [{ bytes }] });
  return { schemaVersion: 1, kind: 'single-frame-specular-capture', manifest: { untouched: true },
    inputs: [resource('group0:0', uniforms), resource('group0:6', bytes), resource('group0:3', new Uint8Array(4))], output: [] };
}
function prepared(b) {
  const result = prepareBoxBoundCapture(capture([b]));
  return new Float32Array(result.capture.inputs[1].parts[0].bytes.buffer, 0, 24);
}
function preparedGroup(boxes) {
  const result = prepareBoxBoundCapture(capture(boxes));
  const bytes = result.capture.inputs[1].parts[0].bytes;
  return { ...result, boxes: boxes.map((_, i) => new Float32Array(bytes.buffer, i * 96, 24)) };
}
// Operation-rounded transcription of the original scalar OBB slabs, not a double oracle.
function original(b, ro, rd) {
  const p = sub(ro, center(b)), unit = axes(b).map(normalize);
  let lo = f(-1e20), hi = f(1e20);
  for (let i = 0; i < 3; i++) {
    const o = dot(p, unit[i]), d = dot(rd, unit[i]), h = b[[3, 7, 11][i]];
    if (Math.abs(d) < f(1e-5)) { if (Math.abs(o) > h) return -1; }
    else {
      let a = f(f(-h - o) / d), c = f(f(h - o) / d);
      if (a > c) [a, c] = [c, a];
      lo = Math.max(lo, a); hi = Math.min(hi, c);
      if (lo > hi) return -1;
    }
  }
  const t = lo > f(.001) ? lo : hi;
  return t <= f(.001) ? -1 : t;
}
function rejects(b, ro, rd) {
  const r = b[21], p = sub(ro, center(b)), dd = dot(rd, rd);
  if (!(r > 0 && r < f(1e6) && [...ro, ...center(b), ...p].every(v => Math.abs(v) < f(1e6))
    && dd >= f(.25) && dd <= f(4))) return false;
  const threshold = f(f(.126) * Math.max(1, f(Math.sqrt(dd))));
  if (!axes(b).every(a => Math.abs(dot(rd, a)) > threshold)) return false;
  const q = sub(p, mul(rd, f(dot(p, rd) / dd)));
  const pad = f(f(f(.01) * len(p)) + f(.01));
  return len(q) > f(r + pad);
}

test('capture clones only box resource path; one 13-box group certificate, all other bytes preserved', () => {
  const value = capture(Array.from({ length: 13 }, (_, i) => box({ center: [i, 0, 0] })));
  // Exercise a nonzero byte offset, like an externally decoded view.
  const old = value.inputs[1].parts[0].bytes, backing = new Uint8Array(3080);
  backing.set(old, 4); value.inputs[1].parts[0].bytes = backing.subarray(4, 3076);
  const before = value.inputs[1].parts[0].bytes.slice();
  const result = prepareBoxBoundCapture(value), next = result.capture;
  const minimum = 12 + 2 * Math.hypot(1, 2, 3) + .01;
  assert.ok(result.stats.groupRadius > minimum);
  assert.deepEqual(result.stats, { active: 13, certified: 13, fallback: 0, slots: 32,
    groupRadius: result.stats.groupRadius });
  assert.notEqual(next, value); assert.notEqual(next.inputs, value.inputs);
  assert.equal(next.inputs[0], value.inputs[0]); assert.equal(next.inputs[2], value.inputs[2]);
  assert.equal(next.output, value.output); assert.equal(next.manifest, value.manifest);
  assert.notEqual(next.inputs[1], value.inputs[1]);
  assert.notEqual(next.inputs[1].parts[0], value.inputs[1].parts[0]);
  assert.equal(next.inputs[1].descriptor, value.inputs[1].descriptor);
  assert.deepEqual(value.inputs[1].parts[0].bytes, before);
  const after = next.inputs[1].parts[0].bytes;
  for (let i = 0; i < before.length; i++) {
    if (Math.floor(i / 4) === 21) continue;
    assert.equal(after[i], before[i], `foreign byte ${i}`);
  }
  const words = new DataView(after.buffer);
  for (let i = 1; i < 32; i++) assert.equal(words.getUint32((i * 24 + 21) * 4, true), 0);
  assert.throws(() => prepareBoxBoundCapture(next), /word 21/);
});

test('strict capture admission: counts, padding, duplicate IDs and buffer extents', () => {
  for (const count of [-1, .5, 33, NaN, Infinity]) assert.throws(() => prepareBoxBoundCapture(capture([], count)), /count/);
  for (const value of [1, -0, NaN]) {
    const c = capture(); new DataView(c.inputs[1].parts[0].bytes.buffer).setFloat32((31 * 24 + 21) * 4, value, true);
    assert.throws(() => prepareBoxBoundCapture(c), /word 21/);
  }
  const c = capture(); c.inputs.push(c.inputs[1]); assert.throws(() => prepareBoxBoundCapture(c), /unique/);
  const short = capture(); short.inputs[1].parts[0].bytes = new Uint8Array(3071);
  assert.throws(() => prepareBoxBoundCapture(short), /extent/);
  const offset = capture(); offset.inputs[0].descriptor.offset = 4;
  assert.throws(() => prepareBoxBoundCapture(offset), /shape/);
  assert.equal(prepareBoxBoundCapture(capture([], 0)).stats.certified, 0);
});

test('Node Buffer-backed captures are copied, not aliased through Buffer.slice', () => {
  const c = capture(), bytes = Buffer.from(c.inputs[1].parts[0].bytes);
  c.inputs[1].parts[0].bytes = bytes;
  const before = Buffer.from(bytes), result = prepareBoxBoundCapture(c);
  assert.deepEqual(bytes, before);
  assert.notEqual(result.capture.inputs[1].parts[0].bytes.buffer, bytes.buffer);
});

test('rotated/thin certificates; degenerate, skewed, negative and nonfinite geometry falls back', () => {
  const a = .71, c = Math.cos(a), s = Math.sin(a);
  for (const b of [box(), box({ half: [1e-5, 200, .001], axes: [[c, s, 0], [-s, c, 0], [0, 0, 1]] }),
    box({ axes: [[1, .0002, 0], [0, 1, 0], [0, 0, 1]] })]) {
    assert.ok(prepared(b)[21] >= 2 * Math.hypot(b[3], b[7], b[11]));
  }
  for (const b of [box({ half: [0, 1, 1] }), box({ half: [-1, 1, 1] }),
    box({ half: [1e-30, 1, 1] }), box({ axes: [[0, 0, 0], [0, 1, 0], [0, 0, 1]] }),
    box({ axes: [[1, .1, 0], [0, 1, 0], [0, 0, 1]] }), box({ center: [NaN, 0, 0] }),
    box({ half: [Infinity, 1, 1] }), box({ axes: [[2, 0, 0], [0, 1, 0], [0, 0, 1]] })]) assert.equal(prepared(b)[21], 0);
});

test('any heterogeneous axes or invalid geometry disables the entire group, not just one box', () => {
  const valid = box(), a = .002, c = Math.cos(a), s = Math.sin(a);
  for (const bad of [box({ axes: [[c, s, 0], [-s, c, 0], [0, 0, 1]] }),
    box({ half: [0, 1, 1] }), box({ center: [Infinity, 1, 1] }),
    box({ axes: [[1, .1, 0], [0, 1, 0], [0, 0, 1]] })]) {
    const result = preparedGroup([valid, bad, valid]);
    assert.deepEqual(result.stats, { active: 3, certified: 0, fallback: 3, slots: 32, groupRadius: 0 });
    for (const b of result.boxes) assert.equal(b[21], 0);
    assert.equal(rejects(result.boxes[0], [100, 0, 0], normalize([1, 1, 1])), false);
  }
  const near = box({ axes: [[1, .0008, 0], [-.0008, 1, 0], [0, 0, 1]] });
  assert.equal(preparedGroup([valid, near]).stats.certified, 2);
  assert.ok(preparedGroup([valid]).stats.groupRadius > 0);
  assert.equal(prepareBoxBoundCapture(capture([], 0)).stats.groupRadius, 0);
});

test('group radius encloses every translated per-box sphere, including remote and thin members', () => {
  const group = preparedGroup([box(), box({ center: [1000, -2000, 3000], half: [1e-5, 300, .001] }),
    box({ center: [-4000, 20, 200] })]);
  for (const b of group.boxes) {
    const required = Math.hypot(...center(b).map((v, i) => v - group.boxes[0][i]))
      + 2 * Math.hypot(b[3], b[7], b[11]) + .01;
    assert.ok(group.boxes[0][21] > required);
  }
});

test('scaled .126 threshold dominates every aligned member raw .125 divisor for |rd| up to two', () => {
  const group = preparedGroup([box(), box({ axes: [[1, -.0009, 0], [.0009, 1, 0], [0, 0, 1]] })]);
  for (let i = 0; i < 1000; i++) {
    const rd = mul(normalize([.125 + i / 2000, .6, .7]), .5 + i / 667);
    const dd = dot(rd, rd);
    if (dd < .25 || dd > 4) continue;
    const threshold = f(f(.126) * Math.max(1, f(Math.sqrt(dd))));
    if (!axes(group.boxes[0]).every(a => Math.abs(dot(rd, a)) > threshold)) continue;
    for (const b of group.boxes) for (const a of axes(b)) assert.ok(Math.abs(dot(rd, a)) > .125);
  }
});

test('guard retains inside, tangent, uncertainty, nonfinite, large-coordinate and near-parallel rays', () => {
  const b = prepared(box()), rd = normalize([1, 1, 1]);
  const perp = normalize([1, -1, 0]);
  for (const ro of [[0, 0, 0], mul(perp, b[21]), mul(perp, f(b[21] + .001)),
    [1e8, 0, 0], [NaN, 0, 0], [Infinity, 0, 0]]) assert.equal(rejects(b, ro, rd), false);
  for (const d of [[1, 0, 0], [1, 1e-6, 0], [0, 0, 0], [NaN, 1, 1], [1e20, 1, 1]]) {
    assert.equal(rejects(b, [100, 100, 0], d), false);
  }
  assert.equal(rejects(b, mul(perp, 100), rd), true, 'genuine line miss is culled');
});

test('original approximate parallel hit outside sphere is retained', () => {
  const b = prepared(box({ half: [.001, .001, .001] }));
  const ro = [0, -1e5, 0], rd = [f(9e-6), 1, f(9e-6)];
  // Ignored x/z drift can exceed the exact box after enough travel.
  const t = original(b, ro, rd);
  assert.ok(t > 0);
  assert.ok(len(add(ro, mul(rd, t))) > b[21], 'accepted approximate hit lies outside certified geometric sphere');
  assert.equal(rejects(b, ro, rd), false);
});

test('seeded CPU f32 full-group oracle: every group rejection implies ALL original OBBs MISS', () => {
  let state = 0x51435;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  let rejected = 0, hits = 0, oracleQueries = 0;
  for (let k = 0; k < 80; k++) {
    const angle = random() * 6.28, c = Math.cos(angle), s = Math.sin(angle);
    const origin = Array.from({ length: 3 }, () => f((random() - .5) * 2e5));
    const commonAxes = [[c, s, .0001], [-s, c, 0], [0, 0, 1]];
    const rows = Array.from({ length: 13 }, (_, i) => box({
      center: i === 0 ? origin : add(origin, Array.from({ length: 3 }, () => f((random() - .5) * 300))),
      half: Array.from({ length: 3 }, () => 10 ** (random() * 6 - 4)),
      axes: commonAxes.map(axis => axis.map(v => v + (random() - .5) * .0002)) }));
    const group = preparedGroup(rows), b = group.boxes[0];
    assert.equal(group.stats.certified, 13);
    assert.ok(b[21] > 0);
    for (let j = 0; j < 600; j++) {
      const extent = b[21];
      const ro = add(center(b), Array.from({ length: 3 }, () => f((random() - .5) * extent * 40)));
      const target = group.boxes[j % 13];
      const d = j % 4 === 0 ? sub(center(target), ro) : Array.from({ length: 3 }, () => f(random() - .5));
      const rd = mul(normalize(d), j % 3 === 0 ? .75 : j % 3 === 1 ? 1 : 1.75);
      const reject = rejects(b, ro, rd);
      if (reject) rejected++;
      for (const member of group.boxes) {
        const t = original(member, ro, rd); oracleQueries++;
        if (t > 0) hits++;
        if (reject) assert.equal(t, -1, JSON.stringify({ ro, rd, box: [...member], t }));
      }
    }
  }
  assert.ok(rejected > 1000, `nonvacuous rejected=${rejected}`);
  assert.ok(hits > 1000, `nonvacuous hits=${hits}`);
  assert.equal(oracleQueries, 624000);
});

function canonical() {
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(fs.readFileSync(new URL('../shaders/webgpu/ray-scene.js', import.meta.url), 'utf8'), context);
  return context.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL();
}
test('transform wraps the complete pinned box loop once; intersectBox and all other code unchanged', () => {
  const source = canonical(), changed = boxBoundsExpand(source);
  const start = source.indexOf('  for (var i = 0; i < boxCount();'), end = source.indexOf('\n\n', start);
  const loop = source.slice(start, end);
  const wrapped = '  if (!boxBoundGroupMiss) {\n' + loop + '\n  }';
  const wrapperStart = changed.indexOf(wrapped);
  assert.ok(wrapperStart > start);
  assert.equal(changed.slice(0, start), source.slice(0, start), 'includes complete unchanged intersectBox');
  assert.equal(changed.slice(wrapperStart + wrapped.length), source.slice(end), 'body query and remaining functions unchanged');
  const guard = changed.slice(start, wrapperStart);
  assert.match(guard, /boxes\[0\]/);
  assert.match(guard, /boxBoundFirst\.matTypePad\.y/);
  assert.match(guard, /0\.126 \* max\(1\.0, sqrt\(boxBoundDD\)\)/);
  assert.equal((guard.match(/boxes\[/g) ?? []).length, 1);
  assert.doesNotMatch(guard, /intersectBox|return makeHit/);
  assert.equal(changed.split(loop).length, 2, 'original loop appears once, byte-identical');
  for (const bad of [changed, source.replace('var tMin = -1.0e20', 'var tMin = -1.0e19'),
    source + '\nfn intersectBox(', source.replace('fn intersectBox(', 'fn intersectBoxChanged('),
    source.replace('if (abs(d) < 1.0e-5)', 'if (abs(d) < 1.0e-6)'),
    source.replace('applyLabBoxMaterial(&hit, pos, boxes[i]);', 'applyLabBoxMaterial(&hit, ro, boxes[i]);'),
    source.replace('i < boxCount();', 'i <= boxCount();'),
    source.replace('fn traceOpaqueSceneResult(', 'fn renamedScene('),
    '/*' + source + '*/', 'fn wrapper() {\n' + source + '\n}', source + '\n/*']) {
    assert.throws(() => boxBoundsExpand(bad), /Box bounds/);
  }
  const commented = '// fn intersectBox( is not a declaration\n' + source;
  assert.ok(boxBoundsExpand(commented).startsWith('// fn intersectBox('));
  assert.throws(() => boxBoundsExpand(null), /string/);
});
