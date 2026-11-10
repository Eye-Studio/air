import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createReliefPreparationLease } from '../rhi/relief-preparation-lease.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const historical = path => execFileSync('git', ['show', 'a6a4c2c6e:' + path],
  { cwd: root, encoding: 'utf8', windowsHide: true });
const h = await loadRayTransport('specular');
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const { functionRange: range, selectStageModuleSource: select } = h.window.EngineWgslModuleSelector;
const apply = h.window.EngineReliefDirectionalBuilder.applyParentERPDirectionalSource;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, orbitalGeometry: false,
  reliefSourceCapability: 'single-point-v3', pointSampleFusion: true,
  globalSupportStep: true, reliefDirectionalBounds: true, solarParentDirectionalBounds: true };
const build = (extra = {}, pass = 'trace') => h.manifest.buildRayPassWGSL(ray, pass, { ...params, ...extra });

function graph(manifest, options) {
  const result = Object.fromEntries(manifest.listRayPasses().filter(p => p.status === 'active')
    .map(p => [p.id, manifest.buildRayPassWGSL(ray, p.id, options)]));
  for (const role of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const transport = manifest['build' + role + 'TransportWGSL'](ray, options);
    result[role + 'Manifest'] = transport.manifest;
    Object.assign(result, transport.files);
  }
  return result;
}

test('OFF preserves every pass and transport byte against the pinned main manifest', () => {
  const window = { ...h.window };
  vm.runInNewContext(historical('shaders/webgpu/ray-pass-manifest.js'), { window });
  const original = graph(window.EngineRayPassManifest, params);
  assert.deepEqual(graph(h.manifest, params), original);
  assert.deepEqual(graph(h.manifest, { ...params, primaryParentDirectionalBounds: false }), original);
  const on = graph(h.manifest, { ...params, primaryParentDirectionalBounds: true });
  assert.notEqual(on.trace, original.trace);
  delete on.trace;
  delete original.trace;
  assert.deepEqual(on, original, 'ON changes trace only, including all transport metadata');
});

test('trace uses the exact existing parent transform before pruning, specialization and fusion', () => {
  const raw = build({ reliefSourceCapability: 'full', pointSampleFusion: false,
    globalSupportStep: false, pruneStageFunctions: false });
  assert.doesNotMatch(raw, /fn parentERPDirectionalTrace/);
  const transformed = apply(raw, range);
  const expectedHelper = range(transformed, 'parentERPDirectionalTrace').text;
  for (const pruneStageFunctions of [false, true]) {
    for (const pointSampleFusion of [false, true]) {
      let expected = pruneStageFunctions ? select(transformed, 'traceMain') : transformed;
      expected = h.window.EngineSinglePointReliefSource.specializeSinglePointReliefSource(expected, range);
      if (pruneStageFunctions) expected = select(expected, 'traceMain');
      if (pointSampleFusion) {
        expected = h.window.EnginePointSampleFusion.fuseSinglePointTraceSample(expected, range);
        expected = h.window.EngineGlobalSupportStep.useGlobalSupportStep(expected, range);
      }
      const actual = build({ primaryParentDirectionalBounds: true, pruneStageFunctions,
        pointSampleFusion, globalSupportStep: pointSampleFusion });
      assert.equal(actual, expected);
      assert.equal(range(actual, 'parentERPDirectionalTrace').text, expectedHelper);
      assert.equal(range(actual, 'traceMain').text, range(raw, 'traceMain').text);
      assert.equal((actual.match(/fn parentERPDirectionalTrace\(/g) ?? []).length, 1);
    }
  }
  const window = {};
  vm.runInNewContext(historical('shaders/webgpu/ray-relief-directional.js'), { window });
  assert.equal(read('shaders/webgpu/ray-relief-directional.js').replace(/\r\n/g, '\n')
    .replace('    applyParentERPDirectionalSource,\n', ''),
  historical('shaders/webgpu/ray-relief-directional.js'));
  // Historical Solar reaches the same private transform without exposing it.
  const solarGraph = { manifest: { entryPoint: 'specularMain', primaryWater: false,
    recordType: 'SpecularCompactPixel' }, files: { 'specular-solar-lighting.wgsl': raw } };
  assert.equal(window.EngineReliefDirectionalBuilder.applySolarParentERPDirectionalGraph(solarGraph, range)
    .files['specular-solar-lighting.wgsl'], transformed);
});

const invalid = [
  { worldGeometry: false }, { globalRelief: false }, { primaryWater: true },
  { primaryWater: undefined }, { cloudTransport: true }, { cloudTransport: undefined },
  ...['full', 'overview-v1', 'regional-v1', 'point-pair-v3-v4'].map(reliefSourceCapability => ({ reliefSourceCapability })),
];
test('manifest rejects nonboolean flags and incompatible active profiles', () => {
  for (const value of [null, 0, 1, 'true', {}, []])
    assert.throws(() => build({ primaryParentDirectionalBounds: value }), /must be boolean/);
  for (const patch of invalid)
    assert.throws(() => build({ ...patch, primaryParentDirectionalBounds: true }), /Primary parent bounds/);
  const saved = h.window.EngineReliefDirectionalBuilder;
  delete h.window.EngineReliefDirectionalBuilder;
  try {
    assert.doesNotThrow(() => build());
    assert.throws(() => build({ primaryParentDirectionalBounds: true }), /builder missing/);
  } finally { h.window.EngineReliefDirectionalBuilder = saved; }
});

function fixture() {
  const requests = [];
  const manifest = { ...h.manifest,
    buildRayPassWGSL(_ray, id, options) {
      requests.push({ id, options });
      return JSON.stringify({ id, ...options });
    },
    ...Object.fromEntries(['Direct', 'Glass', 'Specular', 'Glossy'].map(role =>
      ['build' + role + 'TransportWGSL', (_ray, options) => {
        const stages = role === 'Glass' ? h.manifest.getGlassTransportStages(options)
          : h.manifest[role.toUpperCase() + '_TRANSPORT_STAGES'];
        requests.push({ id: role, options });
        return { manifest: { bytesPerPixel: 16 }, files: Object.fromEntries(stages.map(stage =>
          [stage.file, JSON.stringify({ role, ...options })])) };
      }])),
  };
  const window = { EngineShaderChunks: { webgpuRay: h.ray }, EngineRayPassManifest: manifest,
    EngineReliefPreparationLease: { create: createReliefPreparationLease },
    EngineReflectionDemand: { foldColorPasses: ids => ids } };
  vm.runInNewContext(read('rhi/webgpu-pro-pipelines.js'), { window, GPUShaderStage: { COMPUTE: 4 },
    console: { info() {} }, performance: { now: () => 0 } });
  const device = { createBindGroupLayout: d => d, createPipelineLayout: d => d };
  return { requests, create: extra => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    ...params, sceneBuffers: {}, sceneTextures: {},
    pipelineCache: { async getCompute(_device, d) { d.assertOpen(); return { code: d.code }; } }, ...extra,
  }) };
}

test('RHI defaults OFF, forwards explicit ON, rejects invalid profiles and source/cloud transitions', async () => {
  for (const extra of [{}, { primaryParentDirectionalBounds: false }, { primaryParentDirectionalBounds: true }]) {
    const f = fixture(), api = await f.create(extra);
    try {
      await api.compileReflectionPasses({ skipGlossy: false, skipIndirect: false });
      const trace = f.requests.find(r => r.id === 'trace');
      assert.equal(trace.options.primaryParentDirectionalBounds, extra.primaryParentDirectionalBounds ?? false);
      for (const request of f.requests.filter(r => ['Direct', 'Glass', 'Specular', 'Glossy'].includes(r.id)))
        assert.equal(request.options.primaryParentDirectionalBounds, undefined);
      if (extra.primaryParentDirectionalBounds) {
        api.setCloudTransportDemand(false);
        assert.throws(() => api.setCloudTransportDemand(true), /Primary parent bounds/);
        await assert.rejects(api.prepareReliefSourceCapability('full'), /Primary parent bounds/);
      }
    } finally { await api.stopCompilation(); }
  }
  for (const value of [null, 0, 1, 'true', {}, []])
    await assert.rejects(fixture().create({ primaryParentDirectionalBounds: value }), /must be boolean/);
  for (const patch of invalid)
    await assert.rejects(fixture().create({ ...patch, primaryParentDirectionalBounds: true }), /Primary parent bounds/);
});

test('browser RHI validates before device access and forwards the option', async () => {
  const source = read('rhi/webgpu.js');
  assert.match(source, /primaryParentDirectionalBounds = false/);
  assert.match(source, /createWebGPUProRenderPipelines\(device, \{[^]*?reliefSourceCapability,\s*primaryParentDirectionalBounds,/);
  const window = { EngineWebGPUProPipelines: {}, EngineWebGPUSceneBuffers: {}, EngineWebGPUSceneTextures: {},
    EngineWebGPUProTargets: {}, EngineWebGPUPost: {} };
  // The option guard is tested independently of unrelated browser module imports.
  const start = source.indexOf('async function createWebGPURHI(');
  const guardEnd = source.indexOf("    if (typeof staticSunShadows", start);
  const guard = source.slice(start, guardEnd) + '\n  }';
  const create = vm.runInNewContext('(' + guard + ')', { window });
  for (const patch of [...invalid, { primaryParentDirectionalBounds: 'true' }])
    await assert.rejects(create(null, { ...params, ...patch,
      primaryParentDirectionalBounds: patch.primaryParentDirectionalBounds ?? true }), /Primary parent bounds|must be boolean/);
});
