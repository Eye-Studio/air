import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createReliefPreparationLease } from '../rhi/relief-preparation-lease.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function until(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await flush(); }
  assert.fail('Mock compiler did not reach expected boundary');
}
function fixture() {
  const specular = [
    { id: 'specularPrepare', file: 'z-prepare.wgsl' },
    { id: 'specularLight', file: 'a-light.wgsl', workgroupsZ: 4 },
    { id: 'specularCompose', file: 'compose.wgsl', readonly: true },
  ];
  const stages = { specular, direct: [{ id: 'directLeaf', file: 'direct.wgsl' }],
    glass: [{ id: 'glassLeaf', file: 'glass.wgsl' }], glossy: [{ id: 'glossyLeaf', file: 'glossy.wgsl' }] };
  const graphs = [], builds = [], submitted = [], holds = new Map(), resources = [];
  const source = (id, options) => `${id}\n// exact final ${options.reliefSourceCapability}/${options.cloudTransport}\n`;
  const graph = name => (_, options) => {
    builds.push(name);
    const result = { files: Object.fromEntries(stages[name].map(s => [s.file, source(s.id, options)])),
      manifest: { bytesPerPixel: name === 'specular' ? 384 : 16 } };
    graphs.push(result); return result;
  };
  const window = {
    EngineShaderChunks: { webgpuRay: {} },
    EngineReliefPreparationLease: { create: createReliefPreparationLease },
    EngineWebGPUGlassTransport: { createWebGPUTransport: options => { resources.push(options); return options; } },
    EngineRayPassManifest: {
      buildRayPassWGSL: (_, id, options) => source(id, options),
      ...Object.fromEntries(Object.keys(stages).map(name =>
        [`build${name[0].toUpperCase() + name.slice(1)}TransportWGSL`, graph(name)])),
      getGlassTransportStages: () => stages.glass, getSpecularTransportStages: () => specular,
      DIRECT_TRANSPORT_STAGES: stages.direct, GLOSSY_TRANSPORT_STAGES: stages.glossy,
      PRO_RENDER_CORE_ORDER: ['trace'], PRO_RENDER_REFLECTION_ORDER: ['specular'], PRO_RENDER_OPTIONAL_ORDER: [],
      PASSES: { trace: { entryPoints: { compute: 'traceMain' } }, atmosphere: { entryPoints: { compute: 'atmosphereMain' } } },
    },
  };
  const context = { window, GPUShaderStage: { COMPUTE: 4 }, console: { info() {} }, performance: { now: () => 0 } };
  vm.runInNewContext(read('../rhi/webgpu-pipeline-cache.js'), context);
  vm.runInNewContext(read('../rhi/webgpu-pro-pipelines.js'), context);
  let allocations = 0;
  const device = {
    lost: new Promise(() => {}), limits: { maxBindGroups: 4 },
    createBindGroupLayout: descriptor => { allocations++; return { descriptor }; },
    createPipelineLayout: descriptor => descriptor,
    createShaderModule: ({ code }) => ({ code, getCompilationInfo: async () => ({ messages: [] }) }),
    async createComputePipelineAsync(descriptor) {
      const code = descriptor.compute.module.code;
      submitted.push({ code, entryPoint: descriptor.compute.entryPoint,
        bindGroups: plain(descriptor.layout.bindGroupLayouts.map(group => group.descriptor)) });
      const hold = holds.get(code.split('\n')[0]);
      if (hold) await hold.promise;
      return { descriptor };
    },
  };
  const cache = window.EngineWebGPUPipelineCache.create();
  const create = (options = {}) => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 1, worldGeometry: true, globalRelief: true, primaryTransmission: false,
    primaryWater: false, cloudTransport: false, sceneBuffers: {}, sceneTextures: {},
    ...options,
  });
  return { create, cache, device, submitted, holds, graphs, builds, resources, specular,
    get allocations() { return allocations; } };
}
function frozenTree(value) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  Object.values(value).forEach(frozenTree);
}

test('capture option rejects non-booleans before any GPU allocation; default is disabled', async () => {
  const f = fixture();
  for (const captureReadback of [null, 0, 1, 'true', {}]) {
    await assert.rejects(f.create({ captureReadback }), /captureReadback must be boolean/);
  }
  assert.equal(f.allocations, 0);
  const api = await f.create();
  await api.compilePass('specular');
  assert.throws(() => api.getSpecularCaptureManifest(), /disabled/);
  api.createSpecularTransportResources(2, 3);
  assert.equal(f.resources.at(-1).captureReadback, false);
  await api.stopCompilation();
});

for (const cached of [false, true]) test(`exact successful final source/layout, detached frozen capture (cache=${cached})`, async () => {
  const f = fixture();
  const api = await f.create({ captureReadback: true, pipelineCache: cached ? f.cache : null });
  assert.throws(() => api.getSpecularCaptureManifest(), /incomplete/);
  await api.compilePass('specular');
  const count = f.submitted.length, builds = f.builds.length;
  const manifest = api.getSpecularCaptureManifest();
  assert.deepEqual(plain(manifest.bank), { reliefSourceCapability: 'full', cloudTransport: false });
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.recordStride, 384);
  assert.deepEqual(plain(manifest.stages.map(s => s.id)), f.specular.map(s => s.id));
  for (const [i, stage] of manifest.stages.entries()) {
    const expected = f.specular[i];
    const submitted = f.submitted.find(s => s.code.startsWith(`${stage.id}\n`));
    assert.deepEqual(plain(stage), { id: expected.id, file: expected.file, readonly: Boolean(expected.readonly),
      workgroupsZ: expected.workgroupsZ ?? 1, ...submitted });
  }
  frozenTree(manifest);
  const next = api.getSpecularCaptureManifest();
  assert.notEqual(next, manifest);
  assert.notEqual(next.stages[0].bindGroups, manifest.stages[0].bindGroups);
  assert.throws(() => { manifest.stages[0].bindGroups[0].entries[0].binding = 99; }, TypeError);
  // A getter must not rebuild or consult the mutable assembled file bank.
  for (const graph of f.graphs) for (const key of Object.keys(graph.files)) graph.files[key] = 'not submitted';
  assert.deepEqual(plain(api.getSpecularCaptureManifest()), plain(manifest));
  await api.compilePass('specular');
  assert.equal(f.submitted.length, count);
  assert.equal(f.builds.length, builds);
  api.createSpecularTransportResources(2, 3);
  assert.equal(f.resources.at(-1).captureReadback, true);
  assert.equal(f.resources.at(-1).recordStride, manifest.recordStride);
  await api.stopCompilation();
  assert.throws(() => api.getSpecularCaptureManifest(), /disposed/);
});

test('shared cache hit captures exact submitted source without new GPU compilation', async () => {
  const f = fixture();
  const normal = await f.create({ pipelineCache: f.cache });
  await normal.compilePass('specular');
  const count = f.submitted.length;
  const captured = await f.create({ captureReadback: true, pipelineCache: f.cache });
  await captured.compilePass('specular');
  assert.equal(f.submitted.length, count);
  for (const stage of captured.getSpecularCaptureManifest().stages) {
    assert.equal(captured.pipelines[stage.id], normal.pipelines[stage.id]);
    assert.equal(stage.code, f.submitted.find(s => s.code.startsWith(`${stage.id}\n`)).code);
  }
  await normal.stopCompilation(); await captured.stopCompilation();
});

test('opt-in preserves default shader submissions and only Specular resource allocation opts in', async () => {
  const normal = fixture(), capture = fixture();
  const a = await normal.create(), b = await capture.create({ captureReadback: true });
  for (const api of [a, b]) {
    await api.compilePass('specular');
    await api.compilePass('glossy');
    await api.compilePass('direct');
  }
  assert.deepEqual(capture.submitted, normal.submitted);
  assert.deepEqual(plain(b.getSpecularCaptureManifest().stages.map(s => s.id)), capture.specular.map(s => s.id));
  b.createDirectTransportResources(2, 3);
  b.createGlossyTransportResources(2, 3);
  assert.ok(capture.resources.every(resource => !Object.hasOwn(resource, 'captureReadback')));
  await a.stopCompilation(); await b.stopCompilation();
});

test('cloud preparation does not replace active clear capture before publication', async () => {
  const f = fixture(), api = await f.create({ captureReadback: true, pipelineCache: f.cache });
  await api.compilePass('specular');
  const clear = plain(api.getSpecularCaptureManifest());
  api.setCloudTransportDemand(true);
  await until(() => api.getCloudTransportStatus().state === 'prepared');
  assert.deepEqual(plain(api.getSpecularCaptureManifest()), clear);
  assert.equal(api.publishCloudTransport(), true);
  const cloudy = api.getSpecularCaptureManifest();
  assert.equal(cloudy.bank.cloudTransport, true);
  assert.ok(cloudy.stages.every(s => s.code.includes('full/true')));
  assert.equal(cloudy.recordStride, clear.recordStride);
  await api.stopCompilation();
});

test('active bank capture follows relief commit, rollback and cached return', async () => {
  const f = fixture(), api = await f.create({ captureReadback: true, pipelineCache: f.cache,
    reliefSourceCapability: 'overview-v1' });
  await api.compilePass('specular');
  const original = plain(api.getSpecularCaptureManifest()), pipeline = api.pipelines.specularPrepare;
  const tx = await api.prepareReliefSourceCapability('single-point-v3');
  assert.deepEqual(plain(api.getSpecularCaptureManifest()), original);
  tx.commit();
  const detailed = plain(api.getSpecularCaptureManifest());
  assert.equal(detailed.bank.reliefSourceCapability, 'single-point-v3');
  assert.ok(detailed.stages.every(s => s.code.includes('single-point-v3/false')));
  const count = f.submitted.length;
  tx.rollback(); tx.dispose();
  assert.equal(api.pipelines.specularPrepare, pipeline);
  assert.deepEqual(plain(api.getSpecularCaptureManifest()), original);
  const again = await api.prepareReliefSourceCapability('single-point-v3');
  again.commit(); again.dispose();
  assert.deepEqual(plain(api.getSpecularCaptureManifest()), detailed);
  assert.equal(f.submitted.length, count);
  await api.stopCompilation();
});

test('late failed leaf leaves capture incomplete and remains retryable', async () => {
  const f = fixture(), hold = deferred();
  f.holds.set('specularCompose', hold);
  const api = await f.create({ captureReadback: true });
  const compile = api.compilePass('specular');
  const rejected = assert.rejects(compile, /late pipeline failure/);
  await until(() => f.submitted.some(s => s.code.startsWith('specularCompose\n')));
  assert.throws(() => api.getSpecularCaptureManifest(), /incomplete/);
  hold.reject(Error('late pipeline failure')); await rejected;
  assert.throws(() => api.getSpecularCaptureManifest(), /incomplete/);
  assert.equal(api.pipelines.specularCompose, undefined);
  f.holds.delete('specularCompose');
  await api.compilePass('specular');
  assert.equal(api.getSpecularCaptureManifest().stages.length, 3);
  assert.equal(f.submitted.filter(s => s.code.startsWith('specularPrepare\n')).length, 1);
  await api.stopCompilation();
});

test('stop during pipeline creation cannot publish a late successful leaf', async () => {
  const f = fixture(), hold = deferred();
  f.holds.set('specularCompose', hold);
  const api = await f.create({ captureReadback: true });
  const rejected = assert.rejects(api.compilePass('specular'), /disposed/);
  await until(() => f.submitted.some(s => s.code.startsWith('specularCompose\n')));
  const stopped = api.stopCompilation();
  assert.throws(() => api.getSpecularCaptureManifest(), /disposed/);
  hold.resolve(); await rejected; await stopped;
  assert.equal(api.pipelines.specularCompose, undefined);
  assert.throws(() => api.getSpecularCaptureManifest(), /disposed/);
});

test('abort during pipeline creation rejects capture and prevents late leaf publication', async () => {
  const f = fixture(), hold = deferred(), abort = new AbortController();
  f.holds.set('specularCompose', hold);
  const api = await f.create({ captureReadback: true, signal: abort.signal });
  const rejected = assert.rejects(api.compilePass('specular'), /capture aborted/);
  await until(() => f.submitted.some(s => s.code.startsWith('specularCompose\n')));
  abort.abort(Error('capture aborted'));
  assert.throws(() => api.getSpecularCaptureManifest(), /capture aborted/);
  hold.resolve(); await rejected;
  assert.equal(api.pipelines.specularCompose, undefined);
  await api.stopCompilation();
});
