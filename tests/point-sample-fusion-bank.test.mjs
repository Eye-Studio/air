import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';

// Execute the real bank owner with source builders/cache replaced by host
// recorders, following overview-relief-banks.test.mjs. No GPU is created.
const actual = await loadRayTransport('glass');
const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
function fixture() {
  const primary = [], transport = [], compiled = [];
  const stages = {direct: actual.manifest.DIRECT_TRANSPORT_STAGES,
    specular: actual.manifest.SPECULAR_TRANSPORT_STAGES, glossy: actual.manifest.GLOSSY_TRANSPORT_STAGES};
  const graph = (role, params) => {
    transport.push({role, params});
    const selected = role === 'glass' ? actual.manifest.getGlassTransportStages(params) : stages[role];
    return {manifest: {bytesPerPixel: 16}, files: Object.fromEntries(selected.map(stage =>
      [stage.file, JSON.stringify({role, id: stage.id, ...params})]))};
  };
  const window = {EngineShaderChunks: {webgpuRay: actual.ray},
    EngineReliefPreparationLease: {create: createReliefPreparationLease},
    EngineReflectionDemand: {foldColorPasses: ids => ids},
    EngineRayPassManifest: {...actual.manifest,
      buildRayPassWGSL(_ray, id, params) {
        primary.push({id, params}); return JSON.stringify({id, ...params});
      },
      ...Object.fromEntries(['direct', 'glass', 'specular', 'glossy'].map(role =>
        ['build' + role[0].toUpperCase() + role.slice(1) + 'TransportWGSL', (_ray, params) => graph(role, params)])),
    }};
  vm.runInNewContext(source, {window, GPUShaderStage: {COMPUTE: 4},
    console: {info() {}}, performance: {now: () => 0}});
  const device = {createBindGroupLayout: descriptor => descriptor, createPipelineLayout: descriptor => descriptor};
  const create = options => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, sceneBuffers: {}, sceneTextures: {}, globalRelief: true, worldGeometry: true,
    primaryWater: false, primaryTransmission: true, cloudTransport: false,
    reliefSourceCapability: 'single-point-v3',
    pipelineCache: {async getCompute(received, descriptor) {
      assert.equal(received, device); descriptor.assertOpen(); compiled.push(descriptor);
      return {code: descriptor.code};
    }}, ...options,
  });
  return {create, primary, transport, compiled};
}

async function complete(api) {
  await api.compileReflectionPasses({skipGlossy: false, skipIndirect: false});
}
function assertRouting(records, enabled, label) {
  assert.ok(records.length > 0, label + ': builder must actually run');
  for (const {params} of records) assert.equal(params.pointSampleFusion, enabled,
    label + ': ' + JSON.stringify(params));
}

for (const [name, options] of [['default', {}], ['explicit enable', {pointSampleFusion: true}]]) {
  test('clear dry single-v3 ' + name + ' routes fusion through primary and transport builders', async () => {
    const f = fixture(), api = await f.create(options);
    try {
      await complete(api);
      assert.ok(f.primary.some(call => call.id === 'trace'));
      assert.ok(f.primary.some(call => call.id === 'atmosphere'));
      assertRouting(f.primary, true, 'primary');
      assertRouting(f.transport, true, 'transport');
      assert.deepEqual([...new Set(f.transport.map(call => call.role))].sort(), ['direct', 'glass', 'glossy', 'specular']);
    } finally { await api.stopCompilation(); }
  });
}

test('explicit constructor false disables primary fusion despite internal quiet compilation options', async () => {
  const f = fixture(), api = await f.create({pointSampleFusion: false});
  try {
    await complete(api);
    assertRouting(f.primary, false, 'constructor-disabled primary');
  } finally { await api.stopCompilation(); }
});

test('explicit constructor false disables every transport family', async () => {
  const f = fixture(), api = await f.create({pointSampleFusion: false});
  try {
    await complete(api);
    assertRouting(f.transport, false, 'constructor-disabled transport');
  } finally { await api.stopCompilation(); }
});

for (const [name, options] of [
  ['wet', {primaryWater: true}], ['cloud', {cloudTransport: true}],
  ['full', {reliefSourceCapability: 'full'}], ['overview', {reliefSourceCapability: 'overview-v1'}],
  ['v4/pair', {reliefSourceCapability: 'point-pair-v3-v4'}],
  ['no world', {worldGeometry: false, globalRelief: false, reliefSourceCapability: 'full'}],
]) {
  test(name + ' bank never opts into fusion even with explicit enable', async () => {
    const f = fixture(), api = await f.create({...options, pointSampleFusion: true});
    try {
      await complete(api);
      assertRouting(f.primary, false, name + ' primary');
      assertRouting(f.transport, false, name + ' transport');
    } finally { await api.stopCompilation(); }
  });
}

test('prepared banks use their own relief capability, not the currently published source', async () => {
  const f = fixture(), api = await f.create({reliefSourceCapability: 'overview-v1'});
  const tokens = [];
  try {
    await complete(api);
    for (const capability of ['single-point-v3', 'point-pair-v3-v4', 'full']) {
      const startPrimary = f.primary.length, startTransport = f.transport.length;
      const tx = await api.prepareReliefSourceCapability(capability); tokens.push(tx);
      assert.equal(tx.isReady(), true);
      assertRouting(f.primary.slice(startPrimary), capability === 'single-point-v3', capability + ' prepared primary');
      assertRouting(f.transport.slice(startTransport), capability === 'single-point-v3', capability + ' prepared transport');
      tx.commit();
      assert.equal(api.reliefSourceCapability, capability);
    }
  } finally {
    for (const token of tokens) token.dispose();
    await api.stopCompilation();
  }
});

test('cloud-bank preparation disables fusion before publication without mutating the clear bank', async () => {
  const f = fixture(), api = await f.create();
  try {
    await complete(api);
    const clearTrace = api.pipelines.trace, primaryStart = f.primary.length, transportStart = f.transport.length;
    api.setCloudTransportDemand(true);
    for (let turn = 0; turn < 100 && api.getCloudTransportStatus().state === 'compiling'; turn++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(api.getCloudTransportStatus().state, 'prepared');
    assertRouting(f.primary.slice(primaryStart), false, 'prepared cloud primary');
    assertRouting(f.transport.slice(transportStart), false, 'prepared cloud transport');
    assert.equal(api.cloudTransport, false);
    assert.equal(api.pipelines.trace, clearTrace);
    assert.equal(JSON.parse(clearTrace.code).pointSampleFusion, true);
    assert.equal(api.publishCloudTransport(), true);
    assert.equal(api.cloudTransport, true);
    assert.equal(JSON.parse(api.pipelines.trace.code).pointSampleFusion, false);
  } finally { await api.stopCompilation(); }
});
