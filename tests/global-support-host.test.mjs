import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';
import {registerGlobalSupportStep} from '../shaders/webgpu/global-support-step.mjs';

// Host policy checks only: no shader compiler, filesystem export or GPU.
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('rhi/webgpu-pro-pipelines.js');
const native = read('native/tools/assemble-shaders.mjs');
const actual = await loadRayTransport('glass');

test('registered host policy reaches actual final primary and transport source', () => {
  assert.ok(actual.window.EngineGlobalSupportStep);
  const params = {maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, cloudTransport: false, reliefSourceCapability: 'single-point-v3', pointSampleFusion: true};
  const before = actual.manifest.buildRayPassWGSL(actual.ray, 'trace', {...params, globalSupportStep: false});
  const after = actual.manifest.buildRayPassWGSL(actual.ray, 'trace', {...params, globalSupportStep: true});
  assert.doesNotMatch(before, /globalSupportReach/);
  assert.match(after, /globalSupportReach/);
  const graph = actual.manifest.buildDirectTransportWGSL(actual.ray, {...params, globalSupportStep: true});
  assert.ok(Object.values(graph.files).some(code => code.includes('globalSupportReach')));
});

function fixture() {
  const primary = [], transport = [];
  const graph = (role, params) => {
    transport.push({role, params});
    const stages = role === 'glass' ? actual.manifest.getGlassTransportStages(params)
      : actual.manifest[role.toUpperCase() + '_TRANSPORT_STAGES'];
    return {manifest: {bytesPerPixel: 16}, files: Object.fromEntries(stages.map(stage =>
      [stage.file, JSON.stringify({role, ...params})]))};
  };
  const window = {EngineShaderChunks: {webgpuRay: actual.ray},
    EngineReliefPreparationLease: {create: createReliefPreparationLease},
    EngineReflectionDemand: {foldColorPasses: ids => ids},
    EngineRayPassManifest: {...actual.manifest,
      buildRayPassWGSL(_ray, id, params) { primary.push({id, params}); return JSON.stringify({id, ...params}); },
      ...Object.fromEntries(['direct', 'glass', 'specular', 'glossy'].map(role =>
        ['build' + role[0].toUpperCase() + role.slice(1) + 'TransportWGSL', (_ray, params) => graph(role, params)])),
    }};
  vm.runInNewContext(source, {window, GPUShaderStage: {COMPUTE: 4},
    console: {info() {}}, performance: {now: () => 0}});
  const device = {createBindGroupLayout: d => d, createPipelineLayout: d => d};
  return {primary, transport, create: options => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, sceneBuffers: {}, sceneTextures: {}, globalRelief: true, worldGeometry: true,
    primaryWater: false, cloudTransport: false, reliefSourceCapability: 'single-point-v3',
    pipelineCache: {async getCompute(_device, descriptor) { descriptor.assertOpen(); return {code: descriptor.code}; }},
    ...options,
  })};
}
function routing(f, enabled) {
  assert.ok(f.primary.some(x => x.id === 'trace'));
  assert.ok(f.primary.some(x => x.id === 'atmosphere'));
  assert.deepEqual([...new Set(f.transport.map(x => x.role))].sort(), ['direct', 'glass', 'glossy', 'specular']);
  for (const {params} of [...f.primary, ...f.transport]) assert.equal(params.globalSupportStep, enabled);
}
for (const [name, options, enabled] of [
  ['default', {}, true], ['enable', {globalSupportStep: true}, true],
  ['optout', {globalSupportStep: false}, false], ['unfused', {pointSampleFusion: false}, false],
  ['wet', {primaryWater: true}, false], ['cloud', {cloudTransport: true}, false],
  ...['full', 'overview-v1', 'regional-v1', 'point-pair-v3-v4'].map(reliefSourceCapability =>
    [reliefSourceCapability, {reliefSourceCapability, globalSupportStep: true}, false]),
]) test('RHI policy: ' + name, async () => {
  const f = fixture(), api = await f.create(options);
  try { await api.compileReflectionPasses({skipGlossy: false, skipIndirect: false}); routing(f, enabled); }
  finally { await api.stopCompilation(); }
});
for (const value of [null, 0, 1, 'true', 'false', {}]) test('RHI rejects nonboolean ' + JSON.stringify(value), async () => {
  await assert.rejects(fixture().create({globalSupportStep: value}), /globalSupportStep must be boolean/);
});

test('prepared source banks carry their own policy before publication', async () => {
  const f = fixture(), api = await f.create({reliefSourceCapability: 'overview-v1'});
  const leases = [];
  try {
    await api.compileReflectionPasses({skipGlossy: false, skipIndirect: false});
    for (const capability of ['single-point-v3', 'full']) {
      f.primary.length = f.transport.length = 0;
      const lease = await api.prepareReliefSourceCapability(capability); leases.push(lease);
      assert.equal(lease.isReady(), true);
      routing(f, capability === 'single-point-v3');
      lease.commit();
    }
  } finally { for (const lease of leases) lease.dispose(); await api.stopCompilation(); }
});

test('cloud preparation disables the policy without changing the published clear bank', async () => {
  const f = fixture(), api = await f.create();
  try {
    await api.compileReflectionPasses({skipGlossy: false, skipIndirect: false});
    const clear = api.pipelines.trace;
    f.primary.length = f.transport.length = 0;
    api.setCloudTransportDemand(true);
    for (let i = 0; i < 100 && api.getCloudTransportStatus().state === 'compiling'; i++)
      await new Promise(resolve => setImmediate(resolve));
    assert.equal(api.getCloudTransportStatus().state, 'prepared');
    routing(f, false);
    assert.equal(api.pipelines.trace, clear);
    assert.equal(JSON.parse(clear.code).globalSupportStep, true);
    assert.equal(api.publishCloudTransport(), true);
    assert.equal(JSON.parse(api.pipelines.trace.code).globalSupportStep, false);
  } finally { await api.stopCompilation(); }
});

test('actual ESM hosts import and execute shared registration', async () => {
  for (const [path, target] of [['env/browser/modules.mjs', 'window'], ['native/tools/assemble-shaders.mjs', 'ctx.window']]) {
    const host = read(path);
    const imports = [...host.matchAll(/import\s*\{\s*registerGlobalSupportStep\s*\}\s*from\s*'([^']+)'/g)];
    assert.equal(imports.length, 1);
    const module = await import(new URL(imports[0][1], new URL('../' + path, import.meta.url)));
    assert.equal(module.registerGlobalSupportStep, registerGlobalSupportStep);
    const calls = host.match(/registerGlobalSupportStep\([^;]+\);/g);
    assert.deepEqual(calls, [`registerGlobalSupportStep(${target});`]);
    const window = {};
    vm.runInNewContext(calls[0], {window, ctx: {window}, registerGlobalSupportStep: module.registerGlobalSupportStep});
    assert.equal(typeof window.EngineGlobalSupportStep.useGlobalSupportStep, 'function');
  }
});

function nativeParams(args, params) {
  const start = native.indexOf('function resolveOutDir(');
  const end = native.indexOf('const stagedDir =', start);
  assert.ok(start > 0 && end > start);
  const context = {process: {argv: ['node', 'assembler', ...args], platform: process.platform},
    join, resolve, nativeDir: resolve('native'), secondaryOriginExport: undefined,
    localShadowQueryExport: undefined, primarySkyQueryExport: undefined, params};
  return vm.runInNewContext(native.slice(start, end) + '\nhostSourceParams(params);', context);
}
const relief = {worldGeometry: true, globalRelief: true, primaryWater: false, reliefSourceCapability: 'overview-v1'};
const isolated = ['--out-dir', resolve('isolated-test-output'), '--relief-source-capability', 'single-point-v3', '--point-sample-fusion'];
test('native ordinary overview remains disabled; isolated fused dry relief defaults on', () => {
  assert.equal(nativeParams([], relief).globalSupportStep, false);
  const p = nativeParams(isolated, relief);
  assert.equal(p.globalSupportStep, true);
  assert.equal(p.pointSampleFusion, true);
  assert.equal(p.cloudTransport, false);
  assert.equal(p.reliefSourceCapability, 'single-point-v3');
  assert.match(native, /const params = hostSourceParams\(profile.params\);/);
  assert.match(native, /buildRayPassWGSL\(ray, 'trace', params\)/);
  assert.match(native, /resolveContractParams\(contract, params\)/);
  assert.match(native, /buildRayPassWGSL\(ray, passId, params\)/);
});
test('native optout, fusion guard, wet and nonrelief guards', () => {
  assert.equal(nativeParams([...isolated, '--no-global-support-step'], relief).globalSupportStep, false);
  assert.equal(nativeParams(isolated.slice(0, -1), relief).globalSupportStep, false);
  assert.equal(nativeParams(isolated, {...relief, primaryWater: true}).globalSupportStep, false);
  assert.equal(nativeParams(isolated, {...relief, globalRelief: false}).globalSupportStep, false);
  assert.throws(() => nativeParams(isolated.slice(2), relief), /isolated/);
  assert.throws(() => nativeParams(['--out-dir', resolve('native/shaders/generated'), ...isolated.slice(2)], relief), /isolated/);
  assert.throws(() => nativeParams(['--out-dir', 'isolated', '--point-sample-fusion'], relief), /requires single-point-v3/);
});
test('continuation-generator canonical inputs explicitly retain old policy', () => {
  const inputs = [...source.matchAll(/const canonical = buildRayPassWGSL\(ray, 'indirect', \{[\s\S]*?pruneStageFunctions: false \}\);/g)];
  assert.equal(inputs.length, 2);
  for (const [input] of inputs) assert.match(input, /globalSupportStep: false/);
});
