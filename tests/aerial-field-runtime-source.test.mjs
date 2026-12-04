import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const proPipelinesSource = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');

const h = await loadRayTransport('direct');
const { build } = h.window.EngineAerialField;
const manifest = h.manifest;
const selector = h.window.EngineWgslModuleSelector;
const rocketParams = Object.freeze({
  maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false,
  lineLighting: false, globalRelief: false, cloudTransport: false, primarySkyDeferred: false,
  pruneStageFunctions: false,
});
const fixtureParams = Object.freeze({
  maxSpheres: 1, worldGeometry: true, primaryWater: false, primarySkyDeferred: false,
  pruneStageFunctions: false, globalRelief: false, cloudTransport: false, lineLighting: false,
});
const runtimeRay = manifest.createRuntimeRaySourceProvider(h.ray);
const rawAtmosphere = manifest.buildRayPassWGSL(h.ray, 'atmosphere', rocketParams);
const runtimeAtmosphere = manifest.buildRayPassWGSL(runtimeRay, 'atmosphere', rocketParams);

test('production runtime provider atmosphere differs from raw fixture but both build', () => {
  assert.notEqual(rawAtmosphere, runtimeAtmosphere);
  assert.equal(runtimeAtmosphere.length - rawAtmosphere.length, 772);
  assert.doesNotThrow(() => build(rawAtmosphere));
  assert.doesNotThrow(() => build(runtimeAtmosphere));
});

test('orbitalGeometry does not change atmosphere bytes in this pass', () => {
  for (const provider of [h.ray, runtimeRay]) {
    const off = manifest.buildRayPassWGSL(provider, 'atmosphere', { ...rocketParams, orbitalGeometry: false });
    const on = manifest.buildRayPassWGSL(provider, 'atmosphere', { ...rocketParams, orbitalGeometry: true });
    const unset = manifest.buildRayPassWGSL(provider, 'atmosphere', { ...rocketParams, orbitalGeometry: undefined });
    assert.equal(off, on);
    assert.equal(off, unset);
  }
});

test('builder canonical anchor requires shared runtime provider registration', () => {
  const source = readFileSync(new URL('../shaders/webgpu/ray-aerial-field.js', import.meta.url), 'utf8');
  assert.match(source, /createRuntimeRaySourceProvider\(ray\)/);
  assert.match(source, /for \(const provider of \[runtimeRay, ray\]\)/);
  assert.match(source, /rgbTransport/);
  assert.match(source, /@binding\(11\) var aerialFieldTransmission/);
});

test('production AERIAL_FIELD_ENTRIES bind transmission plane on binding 11 within device cap', () => {
  const produce = proPipelinesSource.slice(proPipelinesSource.indexOf('aerialFieldProduce:'),
    proPipelinesSource.indexOf('aerialFieldResolve:'));
  const resolve = proPipelinesSource.slice(proPipelinesSource.indexOf('aerialFieldResolve:'),
    proPipelinesSource.indexOf('const PRO_BUFFER_VIEW_KEYS'));
  assert.match(produce, /binding: 11[\s\S]*write-only[\s\S]*rgba32float/);
  assert.match(resolve, /binding: 11[\s\S]*read-only[\s\S]*rgba32float/);
  assert.match(proPipelinesSource, /maxStorageTexturesPerShaderStage >= 8/);
});

test('prepareAerialField rejects resolve layout when storage texture cap is seven', async () => {
  const events = [], passes = ['trace', 'direct', 'resolve', 'output', 'atmosphere'];
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineAerialFieldPolicy: { chooseAerialField: () => true },
    EngineAerialField: { build() { events.push('field'); return { producer: 'p', resolve: 'r' }; } },
    EngineWgslModuleSelector: { selectStageModuleSource: (s, e) => s + e },
    EngineReliefPreparationLease: { create: () => ({}) },
    EngineRayPassManifest: {
      createRuntimeRaySourceProvider: ray => ray,
      buildRayPassWGSL: (_, id) => { events.push(id); return id; },
      buildDirectTransportWGSL: () => ({ files: { 'direct.wgsl': 'd' }, manifest: { bytesPerPixel: 16 } }),
      buildGlassTransportWGSL: () => ({ files: {}, manifest: {} }), buildSpecularTransportWGSL: () => ({ files: {}, manifest: {} }),
      buildGlossyTransportWGSL: () => ({ files: {}, manifest: {} }),
      getGlassTransportStages: () => [], getSpecularTransportStages: () => [], getDirectTransportStages: () => [{ id: 'directLeaf', file: 'direct.wgsl' }],
      DIRECT_TRANSPORT_STAGES: [{ id: 'directLeaf', file: 'direct.wgsl' }], GLOSSY_TRANSPORT_STAGES: [],
      PASSES: Object.fromEntries(passes.map(id => [id, { entryPoints: { compute: 'main' } }])),
      PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'resolve', 'output'], PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: ['atmosphere'],
    } };
  const device = { limits: { maxStorageTexturesPerShaderStage: 7 },
    createBindGroupLayout: desc => ({ desc }), createPipelineLayout: desc => desc,
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async () => ({}),
  };
  vm.runInNewContext(proPipelinesSource, { window, GPUShaderStage: { COMPUTE: 4 }, performance: { now: () => 0 }, console });
  const pro = await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 1, worldGeometry: true, primaryWater: false, primaryTransmission: false, cloudTransport: false,
    sceneBuffers: {}, sceneTextures: {},
  });
  await assert.rejects(pro.prepareAerialField(), /eight storage textures/);
  assert.equal(events.filter(id => id === 'field').length, 0, 'field WGSL must not compile when layout exceeds cap');
  await pro.stopCompilation();
});

test('strict rejection on disabled variants and mutated runtime source', () => {
  const pair = build(runtimeAtmosphere);
  for (const bad of [
    null, runtimeAtmosphere + '\nfn aerialFieldMain() {}',
    runtimeAtmosphere.replace('hit1.t > 0.0', 'hit1.t >= 0.0'),
    manifest.buildRayPassWGSL(runtimeRay, 'atmosphere', { ...rocketParams, pruneStageFunctions: true }),
    manifest.buildRayPassWGSL(runtimeRay, 'atmosphere', { ...rocketParams, primarySkyDeferred: true }),
    pair.producer,
  ]) assert.throws(() => build(bad));
  assert.doesNotThrow(() => build(manifest.buildRayPassWGSL(h.ray, 'atmosphere', fixtureParams)));
});

const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL(
  '../native/target/debug/wgsl-validate' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));

test('actual Naga: runtime-built aerial producer and resolve modules assemble', {
  skip: existsSync(validator) ? false : 'Build wgsl-validate or set AIR_WGSL_VALIDATOR',
}, () => {
  const graph = build(runtimeAtmosphere);
  for (const [kind, entry] of [['producer', 'aerialFieldMain'], ['resolve', 'atmosphereMain']]) {
    for (const module of [graph[kind], selector.selectStageModuleSource(graph[kind], entry)]) {
      const result = spawnSync(validator, [], { input: module, encoding: 'utf8', timeout: 30000 });
      assert.equal(result.status, 0, `${kind}: ${result.stderr || result.stdout}`);
    }
  }
});