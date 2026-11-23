import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createProgressiveCore } from '../rhi/progressive-core.mjs';
import { createTransmissionPreparation } from '../rhi/transmission-preparation.mjs';
import { prepareTransmissionDemandObserver } from '../rhi/transmission-demand-observer.mjs';

const actual = await loadRayTransport('glass');
const selectorContext = { window: {} }; vm.createContext(selectorContext);
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), selectorContext);
const sha = text => createHash('sha256').update(text).digest('hex');
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };

function fixture({ realSources = false } = {}) {
  const calls = [], failures = new Map(), holds = new Map(); let ownerCreations = 0, observerPreparations = 0;
  const stages = { direct: actual.manifest.DIRECT_TRANSPORT_STAGES, glass: actual.manifest.getGlassTransportStages({ primaryWater: false }),
    specular: actual.manifest.SPECULAR_TRANSPORT_STAGES, glossy: actual.manifest.GLOSSY_TRANSPORT_STAGES };
  const graph = (ray, name, params) => {
    if (realSources) return actual.manifest[`build${name[0].toUpperCase() + name.slice(1)}TransportWGSL`](ray, params);
    return { manifest: { bytesPerPixel: 16 }, files: Object.fromEntries(stages[name]
      .map(s => [s.file, `${params.cloudTransport ? 'cloud' : 'clear'}:${s.id}`])) };
  };
  const window = { EngineProgressiveCore: { create: createProgressiveCore },
    EngineTransmissionPreparation: { create(options) { ownerCreations++; return createTransmissionPreparation(options); } },
    EngineTransmissionDemandObserver: { prepare(options) { observerPreparations++; return prepareTransmissionDemandObserver(options); } },
    EngineWgslModuleSelector: selectorContext.window.EngineWgslModuleSelector,
    EngineShaderChunks: { webgpuRay: actual.ray },
    EngineReflectionDemand: { foldColorPasses: ids => ids }, EngineRayPassManifest: {
      ...actual.manifest,
      buildRayPassWGSL: (ray, id, p) => realSources ? actual.manifest.buildRayPassWGSL(ray, id, p) : `${p.cloudTransport ? 'cloud' : 'clear'}:${id}`,
      buildDirectTransportWGSL: (ray, p) => graph(ray, 'direct', p), buildGlassTransportWGSL: (ray, p) => graph(ray, 'glass', p),
      buildSpecularTransportWGSL: (ray, p) => graph(ray, 'specular', p), buildGlossyTransportWGSL: (ray, p) => graph(ray, 'glossy', p),
    } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'),
    { window, GPUShaderStage: { COMPUTE: 4 }, console: { info() {} }, performance: { now: () => 0 } });
  const device = { createBindGroupLayout: d => d, createPipelineLayout: d => d, createBindGroup: d => d };
  const cache = { async getCompute(received, d) {
    assert.equal(received, device); d.assertOpen();
    calls.push({ code: d.code, entry: d.entryPoint, hash: sha(d.code), descriptor: d });
    if (holds.has(d.code)) await holds.get(d.code).promise;
    d.assertOpen();
    if (failures.has(d.code)) { const reason = failures.get(d.code); failures.delete(d.code); throw reason; }
    return { code: d.code, getBindGroupLayout: () => 'prepared-layout' };
  } };
  const create = (options = {}) => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, sceneBuffers: {}, sceneTextures: {}, worldGeometry: true, primaryWater: false,
    primaryTransmission: true, cloudTransport: false, pipelineCache: cache, ...options });
  return { create, calls, holds, failures, stages, cache, device,
    get owners() { return ownerCreations; }, get observers() { return observerPreparations; } };
}
const glassCalls = f => f.calls.filter(c => f.stages.glass.some(s => c.code.endsWith(':' + s.id)));
const baseOptions = { skipGlossy: true, skipIndirect: true };
const passes = (api, options = baseOptions) => Array.from(api.getDispatchPlan(options).passes);
async function cloudPrepared(api) {
  for (let i = 0; i < 100; i++) {
    const status = api.getCloudTransportStatus();
    if (status.state === 'prepared') return;
    if (status.state === 'error') throw Error(status.error);
    await flush();
  }
  assert.fail('Bounded cloud preparation did not settle');
}

test('default/explicit-false retain original compile fingerprints and eager reflection order', async () => {
  const a = fixture(), b = fixture();
  const original = await a.create(), explicit = await b.create({ lazyPrimaryTransmission: false });
  await original.compileReflectionPasses(baseOptions); await explicit.compileReflectionPasses(baseOptions);
  // Existing core Promise.all scheduling lets non-family leaves enter the tail
  // while Direct awaits its first child; family parents never hold that tail.
  const expected = ['trace', a.stages.direct[0].id, 'resolve', 'output', 'atmosphere', ...a.stages.direct.slice(1).map(s => s.id),
    ...a.stages.glass.map(s => s.id), ...a.stages.specular.map(s => s.id)].map(id => 'clear:' + id);
  assert.deepEqual(a.calls.map(c => c.code), expected);
  assert.deepEqual(a.calls.map(c => c.hash), expected.map(sha));
  assert.deepEqual(b.calls.map(c => c.hash), a.calls.map(c => c.hash));
  assert.deepEqual(passes(original), ['trace', 'direct', 'glass', 'specular', 'glossy', 'indirect', 'atmosphere', 'output']);
  assert.equal(a.owners, 0); assert.equal(original.isTransmissionReady(), true);
  assert.equal(original.getTransmissionStatus().state, 'ready');
  assert.equal(original.needsTransmissionRealFrame(), false); assert.equal(original.publishTransmission(true), false);
  await original.requestTransmission('noop'); assert.equal(original.observeTransmission(false), undefined);
  await original.retryTransmission(); assert.equal(await original.prepareTransmissionObserver(), null);
  assert.ok(!original.createProBufferBindGroups({}).transmissionFallback);
  await original.stopCompilation(); await explicit.stopCompilation();
});

test('actual default WGSL hashes match independently assembled canonical sources and explicit opt-out', async () => {
  const ray = actual.manifest.createRuntimeRaySourceProvider(actual.ray);
  const p = { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: true, glassSkyStage: false,
    globalRelief: false, cooperativeAtmosphere: false, cloudTransport: false, proPrimarySkyMiss: true, reliefDirectionalBounds: false };
  const direct = actual.manifest.buildDirectTransportWGSL(ray, p);
  const glass = actual.manifest.buildGlassTransportWGSL(ray, p);
  const specular = actual.manifest.buildSpecularTransportWGSL(ray, p);
  const a = fixture({ realSources: true }), b = fixture({ realSources: true });
  const expected = [actual.manifest.buildRayPassWGSL(ray, 'trace', p), direct.files[a.stages.direct[0].file],
    ...['resolve', 'output', 'atmosphere'].map(id => actual.manifest.buildRayPassWGSL(ray, id, p)),
    ...a.stages.direct.slice(1).map(s => direct.files[s.file]), ...a.stages.glass.map(s => glass.files[s.file]),
    ...a.stages.specular.map(s => specular.files[s.file])].map(sha);
  for (const [f, options] of [[a, {}], [b, { lazyPrimaryTransmission: false }]]) {
    const api = await f.create(options); await api.compileReflectionPasses(baseOptions);
    assert.deepEqual(f.calls.map(c => c.hash), expected); await api.stopCompilation();
  }
});

test('lazy ordinary core/reflections prepare without Glass and initialize both Specular modes', async () => {
  const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true });
  assert.ok(f.calls.some(c => c.code === 'clear:transmissionFallback'));
  assert.ok(Array.from(api.corePassOrder).includes('transmissionFallback'));
  await api.compileReflectionPasses(baseOptions);
  assert.equal(glassCalls(f).length, 0); assert.equal(api.hasReflectionPasses(baseOptions), true);
  assert.deepEqual(passes(api), ['trace', 'direct', 'transmissionFallback', 'specular', 'glossy', 'indirect', 'atmosphere', 'output']);
  const off = api.getDispatchPlan({ ...baseOptions, skipSpecular: true });
  assert.deepEqual(Array.from(off.passes), ['trace', 'direct', 'transmissionFallback', 'atmosphere', 'output']);
  assert.equal(off.atmosphereInput, 'fxScratch');
  assert.deepEqual(passes(api, { midPassIds: ['glass', 'specular', 'atmosphere'] }),
    ['trace', 'direct', 'transmissionFallback', 'specular', 'atmosphere', 'output']);
  const bindings = api.createProBufferBindGroups({}); assert.ok(bindings.transmissionFallback);
  assert.deepEqual(bindings.transmissionFallback.layout, bindings.glass.layout);
  assert.equal(api.isTransmissionReady(), false); assert.equal(api.getTransmissionStatus().state, 'unrequested');
  await api.stopCompilation();
});

// Dry Rocket launchpad candidate: same real transmission owner as above; no method3
// module / relief-lease injection (those stay in rocket-direct-browser-admission).
test('dry Rocket-like lazy: warmup skips glass; real-frame draw publishes', async () => {
  const f = fixture();
  const api = await f.create({
    lazyPrimaryTransmission: true,
    primaryTransmission: true,
    primaryWater: false,
    worldGeometry: true,
    orbitalGeometry: true,
    globalRelief: true,
    lineLighting: true,
    cloudTransport: false,
  });
  assert.equal(api.getTransmissionStatus().state, 'unrequested');
  assert.equal(api.getTransmissionStatus().requestedBy, null);
  assert.equal(api.pipelines.glass, undefined);
  await api.compileReflectionPasses(baseOptions);
  assert.equal(glassCalls(f).length, 0, 'reflection warmup skips glass under lazy');
  assert.equal(api.pipelines.glass, undefined);
  assert.ok(api.pipelines.specular, 'sibling specular still prepares');
  assert.equal(api.observeTransmission(false), undefined);
  assert.equal(api.getTransmissionStatus().requestedBy, null);
  assert.equal(glassCalls(f).length, 0);

  await api.requestTransmission('primary-view-demand');
  assert.equal(api.getTransmissionStatus().requestedBy, 'primary-view-demand');
  assert.equal(glassCalls(f).length, f.stages.glass.length);
  assert.ok(api.pipelines.glass);
  assert.equal(api.getTransmissionStatus().state, 'prepared');
  assert.equal(api.needsTransmissionRealFrame(), true);
  assert.equal(api.isTransmissionReady(), false);
  assert.equal(api.publishTransmission(false), false, 'skipped/hold frame does not publish');
  assert.equal(api.isTransmissionReady(), false);
  assert.equal(api.publishTransmission(true), true, 'real-frame draw publishes');
  assert.equal(api.isTransmissionReady(), true);
  assert.equal(api.getTransmissionStatus().state, 'ready');
  assert.equal(api.publishTransmission(true), false, 'second real frame is a no-op once ready');
  assert.ok(passes(api).includes('glass'));
  assert.ok(!passes(api).includes('transmissionFallback'));
  await api.stopCompilation();
});

test('positive demand latches one job; publication requires real frame and complete active Glass', async () => {
  const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true });
  assert.equal(api.observeTransmission(false), undefined); assert.equal(glassCalls(f).length, 0);
  const a = api.observeTransmission(true), b = api.requestTransmission('unknown'); await Promise.all([a, b]);
  assert.equal(glassCalls(f).length, f.stages.glass.length);
  assert.equal(api.getTransmissionStatus().state, 'prepared'); assert.equal(api.needsTransmissionRealFrame(), true);
  assert.equal(api.isTransmissionReady(), false); assert.equal(api.publishTransmission(false), false);
  assert.equal(api.publishTransmission(true), true); assert.equal(api.publishTransmission(true), false);
  assert.equal(api.isTransmissionReady(), true);
  await api.compileReflectionPasses(baseOptions); assert.ok(passes(api).includes('glass'));
  assert.ok(!passes(api).includes('transmissionFallback'));
  assert.throws(() => api.observeTransmission(null), /boolean/); assert.throws(() => api.publishTransmission(1), /real-frame/);
  await api.stopCompilation();
});

test('falsey failure is explicit, retry retains completed leaves, and close suppresses publication', async () => {
  const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true });
  const failedCode = 'clear:' + f.stages.glass[1].id; f.failures.set(failedCode, false);
  await assert.rejects(api.requestTransmission('primary-hit'), reason => reason === false);
  assert.equal(api.getTransmissionStatus().state, 'error'); assert.equal(api.getTransmissionStatus().error, 'false');
  assert.equal(api.getTransmissionStatus().fallbackRequired, true); assert.equal(api.publishTransmission(true), false);
  await api.retryTransmission(); assert.equal(api.publishTransmission(true), true);
  assert.equal(f.calls.filter(c => c.code === failedCode).length, 2);
  assert.equal(f.calls.filter(c => c.code === 'clear:' + f.stages.glass[0].id).length, 1);
  await api.stopCompilation(); assert.equal(api.publishTransmission(true), false);
  const stopped = fixture(), pending = await stopped.create({ lazyPrimaryTransmission: true, progressiveCore: true });
  const work = pending.requestTransmission('before-first-frame'), observer = pending.prepareTransmissionObserver();
  work.catch(() => {}); observer.catch(() => {});
  await pending.stopCompilation(); await assert.rejects(work, /disposed/); await assert.rejects(observer, /disposed/);
  assert.equal(glassCalls(stopped).length, 0); assert.equal(stopped.observers, 0);
});

test('progressive core includes fallback before publication and observer waits on same serialized preparation', async () => {
  const f = fixture(), hold = deferred(), direct = 'clear:' + f.stages.direct[0].id;
  f.holds.set(direct, hold);
  const api = await f.create({ lazyPrimaryTransmission: true, progressiveCore: true });
  assert.deepEqual(f.calls.map(c => c.code), ['clear:trace', 'clear:preview', 'clear:output']);
  const demand = api.requestTransmission('unknown'), observer = api.prepareTransmissionObserver();
  assert.equal(api.prepareTransmissionObserver(), observer);
  await flush(); assert.equal(glassCalls(f).length, 0); assert.equal(f.observers, 0);
  const core = api.requestCoreCompilation(); await flush();
  assert.equal(api.publishCore(), false); assert.equal(f.observers, 0);
  hold.resolve(); await Promise.all([core, demand, observer]);
  assert.ok(f.calls.some(c => c.code === 'clear:transmissionFallback'));
  assert.equal(api.publishCore(), true); assert.equal(f.observers, 1);
  const observerCall = f.calls.find(c => c.entry === 'primaryGlassDemandMain'); assert.ok(observerCall);
  assert.ok(f.calls.indexOf(observerCall) > f.calls.findIndex(c => c.code === 'clear:transmissionFallback'));
  assert.match(observerCall.code, /atomicStore\(&glassTileDemand\[0\],2u\)/);
  await api.stopCompilation();
});

test('cloud catch-up includes fallback and blocks switching to a bank missing newly requested Glass', async () => {
  const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true });
  await api.compileReflectionPasses(baseOptions); api.setCloudTransportDemand(true); await cloudPrepared(api);
  assert.ok(f.calls.some(c => c.code === 'cloud:transmissionFallback')); assert.equal(glassCalls(f).length, 0);
  const demand = api.requestTransmission('new-visible-ring');
  assert.equal(api.publishCloudTransport(), false, 'Prepared cloud bank lacks newly requested Glass');
  assert.equal(api.isTransmissionReady(), false); assert.ok(passes(api).includes('transmissionFallback'));
  await demand; await cloudPrepared(api);
  assert.equal(api.publishCloudTransport(), true); assert.equal(api.cloudTransport, true);
  assert.ok(api.pipelines.glass); assert.equal(api.isTransmissionReady(), false);
  assert.equal(api.publishTransmission(true), true); assert.ok(passes(api).includes('glass'));
  delete api.pipelines.glass; // Fault injection: readiness may never select an absent active-bank family.
  assert.equal(api.isTransmissionReady(), false); assert.equal(api.publishTransmission(true), false);
  assert.ok(passes(api).includes('transmissionFallback'));
  await api.stopCompilation();
});

test('capability, cache requirements and observer preparation failures are explicit', async () => {
  for (const value of [1, 'true', null, {}]) await assert.rejects(fixture().create({ lazyPrimaryTransmission: value }), /capability/);
  await assert.rejects(fixture().create({ lazyPrimaryTransmission: true, primaryTransmission: false }), /capability/);
  await assert.rejects(fixture().create({ lazyPrimaryTransmission: true, primaryGlassDemand: true }), /capability/);
  await assert.rejects(fixture().create({ lazyPrimaryTransmission: true, pipelineCache: null }), /shared pipeline cache/);
  const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true });
  const classifier = actual.ray.createRayProGBufferCommonWGSL();
  const { createPrimaryTransmissionObservationClassifierWGSL } = await import('../shaders/webgpu/primary-glass-demand.mjs');
  f.failures.set(createPrimaryTransmissionObservationClassifierWGSL(classifier, selectorContext.window.EngineWgslModuleSelector.functionRange), null);
  const attempt = api.prepareTransmissionObserver(); await assert.rejects(attempt, reason => reason === null);
  assert.equal(api.prepareTransmissionObserver(), attempt); assert.equal(f.observers, 1);
  assert.equal(api.getTransmissionStatus().state, 'unrequested', 'Host owns conservative observer-error request');
  await api.stopCompilation();
});

test('ascent-prefetch uses existing owner; first positive requestedBy wins; teardown drains', async () => {
  const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true });
  await api.compileReflectionPasses(baseOptions);
  assert.equal(api.getTransmissionStatus().state, 'unrequested');
  await api.requestTransmission('ascent-prefetch');
  await api.requestTransmission('primary-view-demand');
  assert.equal(api.getTransmissionStatus().requestedBy, 'ascent-prefetch',
    'owner keeps first latch; view demand must not overwrite');
  assert.equal(glassCalls(f).length, f.stages.glass.length);
  assert.equal(api.getTransmissionStatus().state, 'prepared');
  const g = fixture(), second = await g.create({ lazyPrimaryTransmission: true });
  await second.compileReflectionPasses(baseOptions);
  await second.requestTransmission('primary-view-demand');
  await second.requestTransmission('ascent-prefetch');
  assert.equal(second.getTransmissionStatus().requestedBy, 'primary-view-demand',
    'first positive view demand preserved when ascent arrives later');
  await api.stopCompilation();
  await second.stopCompilation();
  assert.equal(api.publishTransmission(true), false);
  assert.equal(second.publishTransmission(true), false);
});

test('shutdown drains active Glass and observer compiler jobs and prevents late publication', async () => {
  const { createPrimaryTransmissionObservationClassifierWGSL } = await import('../shaders/webgpu/primary-glass-demand.mjs');
  for (const kind of ['glass', 'observer']) {
    const f = fixture(), api = await f.create({ lazyPrimaryTransmission: true }), hold = deferred();
    const code = kind === 'glass' ? 'clear:' + f.stages.glass[0].id
      : createPrimaryTransmissionObservationClassifierWGSL(actual.ray.createRayProGBufferCommonWGSL(),
        selectorContext.window.EngineWgslModuleSelector.functionRange);
    f.holds.set(code, hold);
    const job = kind === 'glass' ? api.requestTransmission('visible') : api.prepareTransmissionObserver();
    job.catch(() => {}); await flush(); assert.ok(f.calls.some(c => c.code === code));
    let drained = false; const stopping = api.stopCompilation().then(() => drained = true);
    await flush(); assert.equal(drained, false);
    assert.equal(api.publishTransmission(true), false);
    hold.resolve(); await stopping; await assert.rejects(job, /disposed/);
    assert.equal(drained, true); assert.equal(api.isTransmissionReady(), false);
  }
});
