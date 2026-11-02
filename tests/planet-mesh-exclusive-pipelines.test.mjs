import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { registerPlanetMeshBodyAdapter } from '../shaders/webgpu/planet-mesh-body-adapter.mjs';

const actual = await loadRayTransport('glass');
registerPlanetMeshBodyAdapter(actual.window);
const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
const names = ['direct', 'glass', 'specular', 'glossy'];
const builderName = name => `build${name[0].toUpperCase() + name.slice(1)}TransportWGSL`;

function fixture() {
  const calls = [], compiled = [];
  const capture = (kind, options, result) => {
    calls.push({ kind, options: { ...options }, result });
    return result;
  };
  const window = { EngineShaderChunks: { webgpuRay: actual.ray },
    EngineReflectionDemand: { foldColorPasses: ids => ids },
    EngineRayPassManifest: { ...actual.manifest,
      buildRayPassWGSL: (ray, id, options) => capture(id, options,
        actual.manifest.buildRayPassWGSL(ray, id, options)),
      ...Object.fromEntries(names.map(name => [builderName(name), (ray, options) =>
        capture(name, options, actual.manifest[builderName(name)](ray, options))])),
    } };
  vm.runInNewContext(source, { window, GPUShaderStage: { COMPUTE: 4 },
    console: { info() {} }, performance: { now: () => 0 } });
  const device = { createBindGroupLayout: value => value, createPipelineLayout: value => value };
  const options = { maxSpheres: 32, sceneBuffers: {}, sceneTextures: {},
    worldGeometry: true, globalRelief: true, primaryWater: false,
    cloudTransport: false, planetMeshAggregate: true,
    pipelineCache: { async getCompute(_device, descriptor) {
      descriptor.assertOpen(); compiled.push(descriptor.code);
      return { code: descriptor.code };
    } } };
  const create = patch => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(
    device, { ...options, ...patch });
  return { create, calls, compiled };
}

test('exclusive option validates boolean and the complete immutable capability', async () => {
  const f = fixture();
  for (const planetMeshExclusive of [null, 0, 1, 'true', {}, []]) {
    await assert.rejects(f.create({ planetMeshExclusive }), /Planet exclusive source capability/);
  }
  for (const patch of [{ planetMeshAggregate: false }, { globalRelief: false },
    { worldGeometry: false }, ...['overview-v1', 'parent-fine-v1', 'single-point-v3',
      'point-pair-v3-v4', 'unknown'].map(reliefSourceCapability => ({ reliefSourceCapability }))]) {
    await assert.rejects(f.create({ planetMeshExclusive: true, ...patch }), /Planet exclusive source capability/);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.compiled.length, 0);
});

test('every ordinary pass and transport emits exclusive sources without a canonical bank', async () => {
  const f = fixture(), api = await f.create({ planetMeshExclusive: true });
  try {
    await api.compileReflectionPasses();
    for (const id of ['preview', 'transmissionFallback', 'outputDof']) await api.compilePass(id);
    assert.equal(api.canUseAerialFieldSource(), false);
    await assert.rejects(api.prepareAerialField(), /Aerial field requires/);
    for (const id of ['trace', 'atmosphere', 'indirect', 'output', 'preview',
      'transmissionFallback', 'outputDof', ...names]) {
      assert.ok(f.calls.some(call => call.kind === id), id);
    }
    for (const call of f.calls) {
      assert.equal(call.options.planetMeshExclusive, true, call.kind);
      const sources = typeof call.result === 'string' ? [call.result] : Object.values(call.result.files);
      for (const generated of sources) {
        assert.doesNotMatch(generated, /\bplanetMeshCanonicalBody\w*\s*\(/, call.kind);
        assert.doesNotMatch(generated, /\bintersectGlobalRelief\s*\(/, call.kind);
      }
    }
    assert.ok(f.compiled.some(code => code.includes('fn planetMeshBodyHeaderValid(')));
  } finally { await api.stopCompilation(); }
});

test('omitted and false options preserve actual default WGSL byte for byte', async () => {
  for (const planetMeshAggregate of [false, true]) {
    const f = fixture(), api = await f.create({ planetMeshAggregate });
    try {
      await api.compileReflectionPasses();
      for (const call of f.calls) {
        assert.equal(call.options.planetMeshExclusive, false, call.kind);
        const options = { ...call.options };
        delete options.planetMeshExclusive;
        const expected = typeof call.result === 'string'
          ? actual.manifest.buildRayPassWGSL(actual.ray, call.kind, options)
          : actual.manifest[builderName(call.kind)](actual.ray, options);
        assert.deepEqual(call.result, expected, call.kind);
      }
    } finally { await api.stopCompilation(); }
  }
});

test('all builder call sites retain exclusive flag, including forbidden aerial source', () => {
  const markers = ['const graph = transports[id].build(ray, {',
    "const source = buildRayPassWGSL(ray, 'atmosphere', {",
    ': buildRayPassWGSL(ray, effectivePass, {'];
  const scope = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
    primaryPlanetSeed: false,
    lineLighting: true, glassSkyStage: false, globalRelief: true, planetMeshAggregate: true,
    planetMeshExclusive: true, cooperativeAtmosphere: false, proPrimarySkyMiss: true,
    reliefDirectionalBounds: false, solarParentDirectionalBounds: false, passId: 'trace',
    bank: { cloudTransport: false, reliefSourceCapability: 'full' } };
  for (const marker of markers) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, marker);
    const open = source.indexOf('{', start), end = source.indexOf('});', open);
    const options = vm.runInNewContext('(' + source.slice(open, end + 1) + ')', scope);
    assert.equal(options.planetMeshExclusive, true, marker);
  }
});
