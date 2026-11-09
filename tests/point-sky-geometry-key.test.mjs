import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPointSkyQueryGraph } from '../shaders/webgpu/point-sky-query-graph.mjs';
import { createPointSkyGeometryProgram as create, describePointSkyGeometry as describe,
  samePointSkyGeometry as same } from '../engine/render/point-sky-geometry-key.mjs';

const h = await loadRayTransport('glass');
const selector = h.window.EngineWgslModuleSelector;
const sceneLayout = { entries: [0, 16, 18].map(binding => ({ binding, visibility: 4,
  buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage', minBindingSize: binding === 18 ? 4 : 512 } })) };
function sourceOptions(globalRelief = false) {
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { maxSpheres: 1,
    worldGeometry: true, orbitalGeometry: false, primaryWater: false, globalRelief,
    cloudTransport: false, pruneStageFunctions: false });
  const graph = buildPointSkyQueryGraph({ canonical, selector, sceneLayout });
  return { firstGather: graph.stages[0], firstRoot: graph.stages[1], maskStageComments: selector.maskStageComments };
}
const options = sourceOptions();
const program = create(options);
const terrainEpoch = Object.freeze({}), reliefEpoch = Object.freeze({});
function inputs() {
  return { program, frame: new Float32Array(128), config: new Float32Array(16),
    renderOrigin: new Float64Array(3), resolution: [16, 4], terrainEpoch, reliefEpoch };
}
function mutateSource(text) {
  return { ...options, firstRoot: { ...options.firstRoot, code: options.firstRoot.code + text } };
}

test('actual pruned flat and full-relief graph sources pass the closed contract', () => {
  assert.ok(Object.isFrozen(program));
  assert.deepEqual(Reflect.ownKeys(program), []);
  assert.ok(create(sourceOptions(true)));
  assert.ok(same(describe(inputs()), describe(inputs())));
});

test('all 128 frame words have the exact conservative dependency classification', () => {
  const captured = new Set([4, 5, 6, 7, 56, 57, 58, 59, 88, 89, 90, 91]);
  const baseline = describe(inputs());
  for (let i = 0; i < 128; i++) {
    const x = inputs(); x.frame[i] = 1;
    assert.equal(same(baseline, describe(x)), !captured.has(i), `frame word ${i}`);
  }
});

test('all config/origin bits, dimensions and immutable epoch identities matter', () => {
  const baseline = describe(inputs());
  for (const [field, n] of [['config', 16], ['renderOrigin', 3]]) {
    for (let i = 0; i < n; i++) {
      const x = inputs(); x[field][i] = -0;
      assert.equal(same(baseline, describe(x)), false, `${field} -0 ${i}`);
      x[field][i] = field === 'renderOrigin' ? Number.MIN_VALUE : 2 ** -149;
      assert.equal(same(baseline, describe(x)), false, `${field} low bit ${i}`);
    }
  }
  for (const field of ['terrainEpoch', 'reliefEpoch']) {
    assert.equal(same(baseline, describe({ ...inputs(), [field]: Object.freeze({}) })), false);
  }
  for (const resolution of [[8, 4], [16, 8]])
    assert.equal(same(baseline, describe({ ...inputs(), resolution })), false);
  const x = inputs(); x.frame[4] = -0;
  assert.equal(same(baseline, describe(x)), false);
  const large = inputs(); large.renderOrigin[0] = 1e12;
  const lowF64 = describe(large); large.renderOrigin[0] += 0.0001220703125;
  assert.equal(same(lowF64, describe(large)), false);
});

test('snapshots survive caller mutation and require the same actual program object', () => {
  const x = inputs(), key = describe(x);
  x.frame[4] = 3; x.config[0] = 7; x.renderOrigin[0] = 11; x.resolution[0] = 2;
  assert.ok(same(key, describe(inputs())));
  assert.equal(same(key, describe(x)), false);
  options.firstRoot.resources['0:0'] = 'broken';
  assert.ok(same(key, describe(inputs())));
  options.firstRoot.resources['0:0'] = 'scene';
  for (const p of [create(options), create(mutateSource('\n// distinct exact source'))])
    assert.equal(same(key, describe({ ...inputs(), program: p })), false);
  assert.ok(Object.isFrozen(key));
  for (const forged of [{}, Object.freeze({}), { ...key }, null, undefined, 1]) {
    assert.equal(same(forged, forged), false);
    assert.equal(same(key, forged), false);
  }
  assert.throws(() => describe({ ...inputs(), program: Object.freeze({}) }), /branded/);
});

test('unknown uniform reads and bare/pointer/whole-u aliases fail closed', () => {
  for (const expression of ['u.sunDirIntensity.xyz', 'u.cameraForward', 'u.atmosphereParams',
    'u.cloudLayer', 'u.resolutionEyeTime', 'u.newGeometry', 'u', '&u', 'u[0]', '(u).camPosFov'])
    assert.throws(() => create(mutateSource(`\nfn alien() { let x = ${expression}; }`)), /uniform read|alias/);
  assert.ok(create(mutateSource('\n// u.sunDirIntensity\n/* u /* u.cloudLayer */ */')));
  assert.ok(create(mutateSource('\nfn localOnly() { let u = 1.0; let x = u; }')));
  for (const body of ['let u = u;', '{ let u = 1.0; } let x = u.sunDirIntensity;',
    'let alias = u; let u = 1.0;'])
    assert.throws(() => create(mutateSource(`\nfn aliasTest() { ${body} }`)), /uniform read|alias/);
  assert.throws(() => create({ ...mutateSource('\nfn alien() { let x = u.sunDirIntensity; }'),
    maskStageComments: () => '' }), /masker drift/);
  const changed = structuredClone(options.firstRoot);
  changed.code = changed.code.replace('camPosFov: vec4f', 'changed: vec4f');
  assert.throws(() => create({ ...options, firstRoot: changed }), /offset drift/);
});

test('G0 source declarations, roles, read access and layouts must agree', () => {
  for (const change of [
    s => { s.resources['0:0'] = 'terrain'; },
    s => { s.resources['0:17'] = 'terrain'; },
    s => { s.code += '\n@group(0) @binding(17) var<storage, read> unknown: array<f32>;'; s.resources['0:17'] = 'terrain'; },
    s => { s.code = s.code.replace('var<uniform> u:', 'var<uniform> renamed:'); },
    s => { s.code = s.code.replace('var<storage, read> terrainPatch', 'var<storage, read_write> terrainPatch'); },
    s => { s.bindGroups[0].entries[0].buffer.type = 'storage'; },
    s => { s.bindGroups[0].entries.pop(); },
  ]) {
    const firstRoot = structuredClone(options.firstRoot); change(firstRoot);
    assert.throws(() => create({ ...options, firstRoot }), /mapping|read|layout/);
  }
});

test('malformed numeric inputs, sparse arrays, mutable epochs and unknown fields reject', () => {
  for (const [field, value] of [['frame', new Float32Array(127)], ['config', new Float64Array(16)],
    ['renderOrigin', [0, 0, 0]], ['resolution', [1, 1]], ['resolution', [65536, 2]],
    ['resolution', [1.5, 2]], ['resolution', new Array(2)], ['terrainEpoch', {}],
    ['reliefEpoch', Object.freeze({ child: {} })]])
    assert.throws(() => describe({ ...inputs(), [field]: value }), TypeError);
  for (const field of ['frame', 'config', 'renderOrigin']) for (const value of [NaN, Infinity, -Infinity]) {
    const x = inputs(); x[field][0] = value;
    assert.throws(() => describe(x), /finite/);
  }
  assert.throws(() => describe({ ...inputs(), extra: 1 }), /unknown/);
  assert.throws(() => create({ ...options, extra: true }), /unknown/);
  assert.throws(() => create({ ...options, firstGather: { ...options.firstGather, extra: 1 } }), /unknown/);
  if (typeof SharedArrayBuffer !== 'undefined') {
    assert.throws(() => describe({ ...inputs(), frame: new Float32Array(new SharedArrayBuffer(512)) }), /nonshared/);
  }
});

test('accessors are rejected without executing getters at every input boundary', () => {
  let calls = 0;
  const getter = { get() { calls++; throw Error('getter executed'); }, enumerable: true };
  for (const field of Object.keys(inputs())) {
    const x = inputs(); Object.defineProperty(x, field, getter);
    assert.throws(() => describe(x), /accessor/);
  }
  for (const field of ['code', 'resources', 'bindGroups']) {
    const firstRoot = { ...options.firstRoot }; Object.defineProperty(firstRoot, field, getter);
    assert.throws(() => create({ ...options, firstRoot }), /data properties/);
  }
  const top = { ...options }; Object.defineProperty(top, 'maskStageComments', getter);
  assert.throws(() => create(top), /accessor/);
  for (const field of ['resources', 'bindGroups']) {
    const firstRoot = structuredClone(options.firstRoot);
    if (field === 'resources') Object.defineProperty(firstRoot.resources, '0:0', getter);
    else Object.defineProperty(firstRoot.bindGroups[0].entries[0].buffer, 'type', getter);
    assert.throws(() => create({ ...options, firstRoot }), /data properties/);
  }
  const resolution = [16, 4]; Object.defineProperty(resolution, '0', getter);
  assert.throws(() => describe({ ...inputs(), resolution }), /data properties/);
  const epoch = Object.freeze(Object.defineProperty({}, 'x', getter));
  assert.throws(() => describe({ ...inputs(), terrainEpoch: epoch }), /data properties/);
  const frame = new Float32Array(128); Object.defineProperty(frame, 'buffer', getter);
  assert.throws(() => describe({ ...inputs(), frame }), /unadorned/);
  assert.equal(calls, 0);
});
