import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { registerOverviewReliefSource } from '../shaders/webgpu/overview-relief-registration.mjs';
import { specializeOverviewReliefSource, specializeParentFineReliefSource } from '../shaders/webgpu/overview-relief-source.mjs';

const { ray, manifest, window: host } = await loadRayTransport('specular');
const selector = host.EngineWgslModuleSelector, capability = 'parent-fine-v1';
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, lineLighting: false, reliefDirectionalBounds: true };
function expected(source, entry, prune = true, transform = specializeParentFineReliefSource) {
  if (!source.includes('fn globalReliefHeaderOk(')) return source;
  const result = transform(source, selector.functionRange);
  return prune ? selector.selectStageModuleSource(result, entry) : result;
}

test('existing shared browser/native registration exposes both immutable generators', () => {
  const target = {}, api = registerOverviewReliefSource(target);
  assert.ok(Object.isFrozen(api));
  assert.equal(registerOverviewReliefSource(target), api);
  assert.equal(api.specializeOverviewReliefSource, specializeOverviewReliefSource);
  assert.equal(api.specializeParentFineReliefSource, specializeParentFineReliefSource);
  assert.throws(() => registerOverviewReliefSource(null), /target/);
  assert.throws(() => registerOverviewReliefSource({ EngineOverviewReliefSource: {
    specializeOverviewReliefSource, specializeParentFineReliefSource() {},
  } }), /Conflicting/);
  for (const file of ['env/browser/modules.mjs', 'native/tools/assemble-shaders.mjs', 'native/tools/validate-pro-passes.mjs']) {
    const text = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.match(text, /registerOverviewReliefSource\((?:ctx\.)?window\)/);
  }
});

test('all transport families select exact fine transform while preserving full/default and manifest ABI', () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) for (const prune of [false, true]) {
      const params = { ...base, primaryWater, cloudTransport, pruneStageFunctions: prune };
      const build = manifest[`build${family}TransportWGSL`], original = build(ray, params);
      assert.deepEqual(build(ray, { ...params, reliefSourceCapability: 'full' }), original);
      const changed = build(ray, { ...params, reliefSourceCapability: capability });
      assert.deepEqual(changed.manifest, original.manifest);
      assert.deepEqual(Object.keys(changed.files), Object.keys(original.files));
      for (const [file, source] of Object.entries(original.files)) {
        assert.equal(changed.files[file], expected(source, original.manifest.entryPoint, prune), family + '/' + file);
      }
    }
  }
});

test('simple compute selection and existing overview cohort retain their exact transforms', () => {
  for (const id of ['trace', 'atmosphere', 'indirect', 'resolve', 'preview', 'transmissionFallback', 'output']) {
    const original = manifest.buildRayPassWGSL(ray, id, base), entry = manifest.PASSES[id].entryPoints.compute;
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: 'full' }), original);
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: capability }), expected(original, entry));
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...base, reliefSourceCapability: 'overview-v1' }),
      expected(original, entry, true, specializeOverviewReliefSource));
  }
});

test('production Solar equals recorded manual specialization SHA256', () => {
  const params = { ...base, pruneStageFunctions: true };
  const original = manifest.buildSpecularTransportWGSL(ray, params);
  const selected = manifest.buildSpecularTransportWGSL(ray, { ...params, reliefSourceCapability: capability });
  const source = selected.files['specular-solar-lighting.wgsl'];
  assert.equal(source, expected(original.files['specular-solar-lighting.wgsl'], 'specularMain'));
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'd08069ed46651fe4a31e10c72e73d2288090cffeb2addd6db74f585181d1e13a');
});

test('incompatible worlds, missing generator and source drift fail closed without altering defaults', () => {
  for (const extra of [{ worldGeometry: false }, { globalRelief: false }, { reliefSourceCapability: 'parent-fine-v2' }]) {
    const params = { ...base, reliefSourceCapability: capability, ...extra };
    assert.throws(() => manifest.buildSpecularTransportWGSL(ray, params), /capability/);
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', params), /capability/);
  }
  const saved = host.EngineOverviewReliefSource;
  try {
    host.EngineOverviewReliefSource = { specializeOverviewReliefSource };
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: capability }), /generator missing/);
    assert.equal(manifest.buildRayPassWGSL(ray, 'trace', base), manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: 'full' }));
  } finally { host.EngineOverviewReliefSource = saved; }
  try {
    host.EngineOverviewReliefSource = { ...saved, specializeParentFineReliefSource(source, range) {
      assert.ok(source.includes('version != 1.0'));
      return specializeParentFineReliefSource(source.replace('version != 1.0', 'version != 9.0'), range);
    } };
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...base, reliefSourceCapability: capability }), /policy drift/);
  } finally { host.EngineOverviewReliefSource = saved; }
});
