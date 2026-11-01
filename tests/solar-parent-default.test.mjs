import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyParentERPDirectionalSource } from '../tools/candidates/parent-erp-directional.mjs';

const h = await loadRayTransport('specular');
const solar = 'specular-solar-lighting.wgsl';
const range = h.window.EngineWgslModuleSelector.functionRange;
const select = h.window.EngineWgslModuleSelector.selectStageModuleSource;
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  cloudTransport: false, reliefDirectionalBounds: true, lineLighting: false };
const build = params => h.manifest.buildSpecularTransportWGSL(h.ray, params);
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const specializers = {
  full: source => source,
  'single-point-v3': h.window.EngineSinglePointReliefSource.specializeSinglePointReliefSource,
  'point-pair-v3-v4': h.window.EnginePointPairReliefSource.specializePointPairReliefSource,
  'overview-v1': h.window.EngineOverviewReliefSource.specializeOverviewReliefSource,
  'parent-fine-v1': h.window.EngineOverviewReliefSource.specializeParentFineReliefSource,
};

test('enabled clear dry Solar is byte-exact prior private parent transform, after Expand bounds', () => {
  for (const lineLighting of [false, true]) {
    const params = { ...base, lineLighting, pruneStageFunctions: false };
    const original = build(params), before = JSON.stringify(original);
    const changed = build({ ...params, solarParentDirectionalBounds: true });
    assert.deepEqual(changed.manifest, original.manifest);
    assert.deepEqual(Object.keys(changed.files), Object.keys(original.files));
    for (const file of Object.keys(original.files)) {
      assert.equal(changed.files[file], file === solar
        ? applyParentERPDirectionalSource(original.files[file], range) : original.files[file], file);
    }
    assert.match(original.files['specular-expand.wgsl'], /fn parentERPDirectionalTrace\(/);
    assert.doesNotMatch(original.files[solar], /fn parentERPDirectionalTrace\(/);
    assert.match(changed.files[solar], /fn parentERPDirectionalTrace\(/);
    assert.equal(JSON.stringify(original), before);
  }
});

test('all five source cohorts compose exact parent transform with existing specialization and pruning', () => {
  const original = build({ ...base, pruneStageFunctions: false });
  const parent = applyParentERPDirectionalSource(original.files[solar], range);
  for (const [capability, specialize] of Object.entries(specializers)) {
    for (const prune of [false, true]) {
      const params = { ...base, reliefSourceCapability: capability, pruneStageFunctions: prune };
      const baseline = build(params), candidate = build({ ...params, solarParentDirectionalBounds: true });
      let expected = prune ? select(parent, 'specularMain') : parent;
      if (capability !== 'full') {
        expected = specialize(expected, range);
        if (prune) expected = select(expected, 'specularMain');
      }
      assert.equal(candidate.files[solar], expected, capability + '/' + prune);
      assert.deepEqual(candidate.manifest, baseline.manifest);
      for (const file of Object.keys(baseline.files)) {
        if (file !== solar) assert.equal(candidate.files[file], baseline.files[file], capability + '/' + file);
      }
    }
  }
});

test('shared unset/false keeps previous graph, unsupported enabled graphs reject rather than lose features', () => {
  for (const extra of [{}, { primaryWater: true }, { cloudTransport: true },
    { worldGeometry: false, globalRelief: false, reliefDirectionalBounds: false },
    { globalRelief: false, reliefDirectionalBounds: false }, { reliefDirectionalBounds: false }]) {
    const params = { ...base, ...extra };
    assert.deepEqual(build({ ...params, solarParentDirectionalBounds: false }), build(params));
    if (Object.keys(extra).length) assert.throws(() => build({ ...params, solarParentDirectionalBounds: true }),
      /Solar parent bounds require|world relief geometry/);
  }
});

test('missing shared parent generator fails closed only when requested', () => {
  const saved = h.window.EngineReliefDirectionalBuilder;
  try {
    h.window.EngineReliefDirectionalBuilder = { ...saved, applySolarParentERPDirectionalGraph: undefined };
    assert.throws(() => build({ ...base, solarParentDirectionalBounds: true }), /Solar parent bound builder missing/);
    assert.deepEqual(build(base), build({ ...base, solarParentDirectionalBounds: false }));
  } finally { h.window.EngineReliefDirectionalBuilder = saved; }
});

test('RHI and native forwarding source contracts preserve QA baseline and clear-bank restriction (not host execution)', () => {
  const pro = read('rhi/webgpu-pro-pipelines.js'), rhi = read('rhi/webgpu.js');
  assert.match(pro, /reliefDirectionalBounds = !planetMeshAggregate && globalRelief && worldGeometry && !primaryWater/);
  assert.match(pro, /solarParentDirectionalBounds = reliefDirectionalBounds && !primaryWater/);
  assert.match(pro, /typeof solarParentDirectionalBounds !== 'boolean'/);
  assert.match(pro, /solarParentDirectionalBounds && \(!reliefDirectionalBounds \|\| primaryWater\)/);
  assert.match(pro, /solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false/);
  assert.match(rhi, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
  assert.match(rhi, /outwardParams\?\.get\('framePerf'\) === '1' && outwardParams\.get\('solarSkyCompare'\) === '1'/);
  assert.match(rhi, /solarParentDirectionalBounds: !planetMeshAggregate && globalRelief && worldGeometry && !primaryWater && !privateSolarComparisonRequested/);
  const native = read('native/tools/assemble-shaders.mjs');
  assert.match(native, /solarParentDirectionalBounds: params\.globalRelief === true && params\.worldGeometry === true\s*&& params\.primaryWater === false && params\.cloudTransport === false/);
});

test('actual host option declarations snapshot defaults, reject invalid flags and restrict clear banks', () => {
  const pro = read('rhi/webgpu-pro-pipelines.js');
  const start = pro.indexOf('    const { planetMeshAggregate ='), end = pro.indexOf('    if (typeof proPrimarySkyMiss', start);
  const capture = new Function('options', 'globalRelief', 'worldGeometry', 'primaryWater',
    pro.slice(start, end) + '\nreturn () => solarParentDirectionalBounds;');
  for (const globalRelief of [false, true]) for (const worldGeometry of [false, true]) for (const primaryWater of [false, true]) {
    const options = {}, value = globalRelief && worldGeometry && !primaryWater;
    const get = capture(options, globalRelief, worldGeometry, primaryWater);
    assert.equal(get(), value); options.solarParentDirectionalBounds = !value; assert.equal(get(), value);
    assert.equal(capture({ solarParentDirectionalBounds: false }, globalRelief, worldGeometry, primaryWater)(), false);
  }
  for (const value of [null, 0, 1, 'true']) assert.throws(() => capture({ solarParentDirectionalBounds: value }, true, true, false), /Solar parent relief/);
  assert.throws(() => capture({ reliefDirectionalBounds: false, solarParentDirectionalBounds: true }, true, true, false), /Solar parent relief/);
  const policy = new Function('solarParentDirectionalBounds', 'bank', 'return ' + pro.match(/solarParentDirectionalBounds: ([^\n]+),/)[1]);
  assert.equal(policy(true, { cloudTransport: false }), true);
  assert.equal(policy(true, { cloudTransport: true }), false);
  assert.equal(policy(false, { cloudTransport: false }), false);
});

test('actual private QA predicate cannot disable the ordinary path on a public origin', () => {
  const rhi = read('rhi/webgpu.js'), start = rhi.indexOf('    const outwardParams ='), end = rhi.indexOf('    let outwardPacketQualification', start);
  const policy = new Function('location', 'URLSearchParams', rhi.slice(start, end) + '\nreturn privateSolarComparisonRequested;');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(policy({ hostname: host, search: '?framePerf=1&solarSkyCompare=1' }, URLSearchParams), true);
    assert.equal(policy({ hostname: host, search: '?solarSkyCompare=1' }, URLSearchParams), false);
  }
  assert.equal(policy({ hostname: 'airengine.tech', search: '?framePerf=1&solarSkyCompare=1' }, URLSearchParams), false);
});

test('comparison precondition rejects an already optimized default owner rather than timing a duplicate transform', async () => {
  const pro = read('rhi/webgpu-pro-pipelines.js'), start = pro.indexOf('    function prepareSolarSkyComparison('), end = pro.indexOf('      requireBankOpen(activeBank);', start);
  const create = new Function('solarParentDirectionalBounds', pro.slice(start, end) + 'return Promise.resolve("canonical QA owner");}\nreturn prepareSolarSkyComparison;');
  await assert.rejects(create(true)({ variant: 'parent-grazing' }), /explicit canonical QA source owner/);
  assert.equal(await create(false)({ variant: 'parent-grazing' }), 'canonical QA owner');
});
