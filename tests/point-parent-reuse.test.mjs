import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { elideOpaquePointParent as elide } from '../tools/candidates/point-parent-elision.mjs';
import { reusePointParent as reuse } from '../tools/candidates/point-parent-reuse.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, reliefSourceCapability: 'single-point-v3',
  lineLighting: false, cloudTransport: false, pointSampleFusion: true };
const graphs = [false, true].map(reliefDirectionalBounds =>
  manifest.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds,
    solarParentDirectionalBounds: reliefDirectionalBounds }));
const sources = graphs.flatMap(g => Object.values(g.files))
  .filter(s => s.includes('fn pointFusionField(')).map(s => elide(s, range));
const source = sources[0];
const names = ['pointFusionField', 'pointFusionLocalTrace', 'globalReliefTraceSample'];
const fn = (s, name) => range(s, name).text;
function replaceFn(s, name, text) {
  const r = range(s, name);
  return s.slice(0, r.start) + text + s.slice(r.end);
}
const parentBefore = '    let parentHeight = globalReliefSampleHeight(ll.x, ll.y);';
const parentAfter = `    var parentHeight = 0.0;
    if (parentResult.z == 1.0) {
      parentHeight = parentResult.y;
    } else {
      parentHeight = globalReliefSampleHeight(ll.x, ll.y);
    }`;
const latLon = '    let ll = globalReliefLatLon(globalReliefDirection(pos));\n';
const lazyParentAfter = parentAfter.replace('    } else {\n', '    } else {\n  ' + latLon);
const directional = s => s.includes('parentERPDirectionalTrace(pos, rd, ll,');

test('actual old fused/elided graphs change only three pinned functions, not layouts or roots', () => {
  assert.equal(sources.length, 6);
  for (const s of sources) {
    const output = reuse(s, range);
    assert.equal(fn(output, 'globalReliefField'), fn(s, 'globalReliefField'));
    let restored = output;
    for (const name of names) restored = replaceFn(restored, name, fn(s, name));
    assert.equal(restored, '// pointParentReuse:exact-live-parent\n' + s);
    let field = fn(output, names[0]).replace(') -> vec3f {', ') -> f32 {')
      .replace('vec3f(globalReliefRadialAltitude(pos) - sample.x, 0.0, 0.0)',
        'globalReliefRadialAltitude(pos) - sample.x')
      .replace('vec3f(globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y), height, 1.0)',
        'globalReliefRadialAltitude(pos) - mix(height, sample.x, sample.y)');
    assert.equal(field, fn(s, names[0]));
    const oldLocal = fn(s, names[1]);
    const needsLatLon = directional(oldLocal);
    const local = fn(output, names[1])
      .replace('coordinate: vec2f, parentResult: vec3f)', 'coordinate: vec2f)')
      .replace(needsLatLon ? parentAfter : lazyParentAfter,
        (needsLatLon ? '' : latLon) + parentBefore);
    assert.equal(local, fn(s, names[1]), 'all local bounds, reductions and early-outs unchanged');
    const trace = fn(output, names[2])
      .replace('let parentResult = pointFusionField(pos, d, frame, coordinate);\n      let field = parentResult.x;',
        'let field = pointFusionField(pos, d, frame, coordinate);')
      .replace('frame, coordinate, parentResult)', 'frame, coordinate)');
    assert.equal(trace, fn(s, names[2]), 'all trace branches and vec4 component layouts unchanged');
    assert.equal(fn(output, 'intersectGlobalReliefDistance'), fn(s, 'intersectGlobalReliefDistance'));
  }
  for (const g of graphs) {
    const out = { ...g, files: { ...g.files } };
    for (const [file, code] of Object.entries(g.files)) {
      if (code.includes('fn pointFusionField(')) out.files[file] = reuse(elide(code, range), range);
      else assert.equal(out.files[file], code);
    }
    assert.deepEqual(out.manifest, g.manifest);
    assert.deepEqual(Object.keys(out.files), Object.keys(g.files));
  }
});

function executeField(text, weight, poison = false) {
  const calls = [];
  const body = text.slice(text.indexOf('{') + 1, -1).replace(/\b(\d+)u\b/g, '$1');
  const run = new Function('pos', 'd', 'frame', 'coordinate', 'globalRelief', 'u32',
    'pointHeightSample', 'globalReliefRadialAltitude', 'globalReliefLatLon',
    'globalReliefDirection', 'globalReliefSampleHeight', 'mix', 'vec3f', body);
  const value = run({}, 0, {}, {}, [0, 0, 0], Math.trunc,
    () => { calls.push('point'); return { x: 7, y: weight }; }, () => 101,
    () => ({ x: 0, y: 0 }), p => p, () => {
      calls.push('parent');
      if (poison) throw Error('parent evaluated');
      return 19;
    }, (a, b, t) => a * (1 - t) + b * t, (x, y, z) => ({ x, y, z }));
  return { value, calls };
}

test('field validity records actual evaluation, never inferred point geometry', () => {
  const before = fn(source, names[0]), after = fn(reuse(source, range), names[0]);
  assert.deepEqual(executeField(after, 1, true),
    { value: { x: 94, y: 0, z: 0 }, calls: ['point'] });
  for (const weight of [0, 0.25, 0.5, 1 - 2 ** -24, 1 + 2 ** -23]) {
    const old = executeField(before, weight), current = executeField(after, weight);
    assert.equal(current.value.x, old.value);
    assert.deepEqual(current.value, { x: old.value, y: 19, z: 1 });
    assert.deepEqual(current.calls, ['point', 'parent']);
  }
});

test('parent fallback is lazy, exact-validity guarded, after every existing reach early-out', () => {
  for (const s of sources) {
    const old = fn(s, names[1]), local = fn(reuse(s, range), names[1]);
    const needsLatLon = directional(old);
    const replacement = needsLatLon ? parentAfter : lazyParentAfter;
    const signature = old.slice(0, old.indexOf('{'));
    const prefix = old.slice(signature.length, old.indexOf((needsLatLon ? '' : latLon) + parentBefore));
    assert.ok(local.includes(prefix), 'unchanged early-outs and blendAxes entry precede reuse');
    assert.ok(prefix.includes('if (reach <= safeDistance)'));
    assert.ok(prefix.includes('if (any(blendAxes))'));
    assert.ok(local.includes(replacement));
    if (!needsLatLon) {
      assert.equal(local.split('let ll =').length, 2);
      assert.ok(local.indexOf('let ll =') > local.indexOf('} else {'));
    }
    assert.ok(!local.includes('select(parentResult'));
    const body = replacement.replace('var parentHeight', 'let parentHeight') + '\nreturn parentHeight;';
    const execute = new Function('parentResult', 'll', 'globalReliefSampleHeight',
      'pos', 'globalReliefDirection', 'globalReliefLatLon', body);
    let projections = 0;
    const run = (result, ll, sample) => execute(result, ll, sample, {},
      p => { projections++; return p; }, () => ({ x: 0, y: 0 }));
    let calls = 0;
    const sample = () => { calls++; return 19; };
    assert.equal(run({ y: 23, z: 1 }, {}, () => { throw Error('valid parent resampled'); }), 23);
    assert.equal(projections, 0, 'valid path never evaluates fallback projection');
    for (const z of [0, -1, 0.5, 2, NaN]) {
      assert.equal(run({ y: -999, z }, { x: 0, y: 0 }, sample), 19);
    }
    assert.equal(calls, 5);
    assert.equal(projections, needsLatLon ? 0 : 5);
  }
});

test('all function hashes, duplicates, missing functions and stale ranges fail closed', () => {
  for (const name of ['globalReliefField', ...names]) {
    const original = fn(source, name);
    assert.throws(() => reuse(replaceFn(source, name, original.replace('{', '{\n// drift')), range));
    assert.throws(() => reuse(source + '\n' + original, range));
    assert.throws(() => reuse(replaceFn(source, name, ''), range));
  }
  const r = range(source, names[0]);
  for (const invalid of [null, {}, { ...r, start: -1 }, { ...r, start: r.start + 0.5 },
    { ...r, end: source.length + 1 }, { ...r, end: NaN }, { ...r, text: r.text + ' ' },
    range(source, 'globalReliefNormal')]) {
    assert.throws(() => reuse(source, () => invalid));
  }
  assert.throws(() => reuse(source, () => { throw Error('stale range'); }));
});

test('requires exact old elision/fusion/capability markers and rejects repeated use', () => {
  for (const marker of ['// pointParentElision:exact-weight-one\n',
    '// pointSampleFusion:v3-single-invocation\n', '// singlePointReliefSource:v3-parent1-no-camera\n']) {
    assert.throws(() => reuse(source.replace(marker, ''), range));
    assert.throws(() => reuse(marker + source, range));
    assert.throws(() => reuse(source.replace(marker, marker.replace(':', ':stale-')), range));
  }
  assert.throws(() => reuse(reuse(source, range), range));
  assert.throws(() => reuse(graphs[0].files['specular-expand.wgsl'], range));
  for (const value of [null, {}, 1, '']) assert.throws(() => reuse(value, range));
  assert.throws(() => reuse(source, null));
  const implementation = readFileSync(new URL('../tools/candidates/point-parent-reuse.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(implementation, /^\s*import\b/m, 'pure source transform, no host imports');
});

test('optional Naga validates all six complete affected modules',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
    for (const s of sources) {
      const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
        input: reuse(s, range), encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    }
  });
