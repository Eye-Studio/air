import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';

const actual = await loadRayTransport('direct');
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
async function until(predicate) {
  for (let i = 0; i < 150; i++) { if (predicate()) return; await tick(); }
  assert.fail('bounded runtime preparation did not settle');
}
function fixture({real = false, install = true} = {}) {
  const calls = [], folds = [], holds = new Map(), failures = new Map();
  const stages = {direct: actual.manifest.DIRECT_TRANSPORT_STAGES,
    glass: actual.manifest.getGlassTransportStages({primaryWater: false}),
    specular: actual.manifest.getSpecularTransportStages({primaryWater: false}),
    glossy: actual.manifest.GLOSSY_TRANSPORT_STAGES};
  const code = (p, id) => `${p.reliefSourceCapability}/${p.cloudTransport ? 'clouds' : 'clear'}:${id}`;
  const graph = (name, p) => ({manifest: {bytesPerPixel: 16},
    files: Object.fromEntries(stages[name].map(stage => [stage.file, code(p, stage.id)]))});
  const window = {...actual.window, EngineReliefPreparationLease: {create: createReliefPreparationLease},
    EngineReflectionDemand: {foldColorPasses: ids => ids},
    EngineRayPassManifest: real ? actual.manifest : {...actual.manifest,
      buildRayPassWGSL: (_ray, id, p) => code(p, id),
      ...Object.fromEntries(Object.keys(stages).map(name =>
        [`build${name[0].toUpperCase() + name.slice(1)}TransportWGSL`, (_ray, p) => graph(name, p)]))}};
  if (install) {
    vm.runInNewContext(read('shaders/webgpu/local-shadow-method.js'), {window});
    if (!real) {
      const shared = window.EngineLocalShadowMethod;
      window.EngineLocalShadowMethod = {...shared, specialize(source, method, entry) {
        folds.push({source, method, entry}); return source + '@' + shared.classify(method).key;
      }};
    }
  } else delete window.EngineLocalShadowMethod;
  vm.runInNewContext(read('rhi/webgpu-pro-pipelines.js'), {window,
    GPUShaderStage: {COMPUTE: 4}, console: {info() {}}, performance: {now: () => 0}});
  const device = {createBindGroupLayout: x => x, createPipelineLayout: x => x};
  const create = options => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, primaryTransmission: false,
    cloudTransport: false, sceneBuffers: {}, sceneTextures: {}, reliefSourceCapability: 'regional-v1',
    localShadowMethod: 0,
    pipelineCache: {async getCompute(_device, descriptor) {
      descriptor.assertOpen(); calls.push(descriptor);
      const hold = [...holds].find(([key]) => descriptor.code.includes(key))?.[1];
      if (hold) await hold.promise;
      descriptor.assertOpen();
      const failure = [...failures].find(([key]) => descriptor.code.includes(key));
      if (failure) throw failure[1];
      return {code: descriptor.code};
    }}, ...options});
  return {create, calls, folds, holds, failures, window};
}

test('null default needs no API and retains legacy sources; invalid opt-in fails explicitly', async () => {
  const f = fixture({install: false});
  const api = await f.create({localShadowMethod: null});
  assert.equal(api.getLocalShadowStatus().state, 'disabled');
  assert.ok(f.calls.every(call => !call.code.includes('@')));
  assert.throws(() => api.requestLocalShadowMethod(2), /not enabled/);
  await api.stopCompilation();
  await assert.rejects(f.create(), /module required/);
  const installed = fixture();
  for (const value of [undefined, '2', NaN, -1, 3.1]) {
    if (value === undefined) continue;
    await assert.rejects(installed.create({localShadowMethod: value}), /finite number/);
  }
});

test('omitted and null options preserve every real legacy shader source byte', async () => {
  const f = fixture({real: true, install: false});
  const options = {localShadowMethod: undefined, reliefSourceCapability: 'full', globalRelief: false, worldGeometry: false};
  const omitted = await f.create(options);
  await omitted.compileReflectionPasses({skipGlossy: true, skipIndirect: true});
  const legacy = f.calls.map(call => ({code: call.code, entryPoint: call.entryPoint}));
  await omitted.stopCompilation(); f.calls.length = 0;
  const explicit = await f.create({...options, localShadowMethod: null});
  await explicit.compileReflectionPasses({skipGlossy: true, skipIndirect: true});
  assert.deepEqual(f.calls.map(call => ({code: call.code, entryPoint: call.entryPoint})), legacy);
  for (const [kind, stages, build] of [
    ['direct', actual.manifest.DIRECT_TRANSPORT_STAGES, actual.manifest.buildDirectTransportWGSL],
    ['specular', actual.manifest.getSpecularTransportStages({primaryWater: false}), actual.manifest.buildSpecularTransportWGSL],
  ]) {
    const graph = build(actual.manifest.createRuntimeRaySourceProvider(actual.ray), {maxSpheres: 32, primaryWater: false, primaryTransmission: false,
      worldGeometry: false, orbitalGeometry: true, lineLighting: true, glassSkyStage: false,
      globalRelief: false, cloudTransport: false, proPrimarySkyMiss: false, reliefDirectionalBounds: false,
      solarParentDirectionalBounds: false, reliefSourceCapability: 'full', globalSupportStep: false,
      pointSampleFusion: false, cooperativeAtmosphere: false});
    for (const stage of stages) {
      assert.ok(legacy.some(call => call.code === graph.files[stage.file]), `${kind}/${stage.id} is exact canonical legacy source`);
    }
  }
  await explicit.stopCompilation();
});

test('same F32 bucket shares all pipelines; exact 2.5 remains separate from above 2.5', async () => {
  const f = fixture(), api = await f.create({localShadowMethod: 2});
  const initial = f.calls.length, trace = api.pipelines.trace;
  api.requestLocalShadowMethod(2.49);
  assert.equal(api.publishLocalShadowMethod(true), false);
  assert.equal(f.calls.length, initial);
  api.requestLocalShadowMethod(2.5);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(f.calls.length, initial + 1, 'only Direct lighting differs without Specular demand');
  assert.equal(api.getLocalShadowStatus().active, 2);
  assert.equal(api.publishLocalShadowMethod(false), false);
  assert.equal(api.publishLocalShadowMethod(true), true);
  assert.equal(api.pipelines.trace, trace);
  assert.match(api.pipelines.directLighting.code, /@analytic\/sampled3$/);
  api.requestLocalShadowMethod(2.5 + 1e-9);
  assert.equal(api.getLocalShadowStatus().state, 'ready');
  api.requestLocalShadowMethod(2.500001);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  api.publishLocalShadowMethod(true);
  assert.match(api.pipelines.directLighting.code, /@analytic\/analytic$/);
  assert.ok(f.folds.every(fold => /:(directLighting|specularLighting)$/.test(fold.source)));
  await api.stopCompilation();
});

test('pending revert and newest wins drain started work without publishing obsolete variants', async () => {
  const f = fixture(), api = await f.create(), old = api.pipelines.directLighting, hold = deferred();
  f.holds.set('directLighting@sampled4/single', hold);
  api.requestLocalShadowMethod(1);
  await until(() => f.calls.some(c => c.code.endsWith('@sampled4/single')));
  api.requestLocalShadowMethod(0);
  assert.equal(api.getLocalShadowStatus().state, 'ready');
  assert.equal(api.publishLocalShadowMethod(true), false);
  api.requestLocalShadowMethod(2); api.requestLocalShadowMethod(3);
  assert.equal(api.pipelines.directLighting, old);
  hold.resolve();
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(api.getLocalShadowStatus().requested, 3);
  assert.equal(api.getLocalShadowStatus().active, 0);
  assert.equal(api.publishLocalShadowMethod(true), true);
  assert.equal(api.getLocalShadowStatus().active, 3);
  assert.ok(!f.calls.some(c => c.code.endsWith('@sampled4/sampled3')), 'superseded queued method was never compiled');
  await api.stopCompilation();
});

test('errors are visible and never automatically retried', async () => {
  const f = fixture(), api = await f.create();
  f.failures.set('@sampled4/sampled3', Error('compiler witness'));
  api.requestLocalShadowMethod(2);
  await until(() => api.getLocalShadowStatus().state === 'error');
  const count = f.calls.length;
  for (let i = 0; i < 5; i++) { api.requestLocalShadowMethod(2); api.publishLocalShadowMethod(true); await tick(); }
  assert.equal(f.calls.length, count);
  assert.equal(api.getLocalShadowStatus().active, 0);
  assert.equal(api.getLocalShadowStatus().error, 'compiler witness');
  api.requestLocalShadowMethod(3);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(api.publishLocalShadowMethod(true), true);
  await api.stopCompilation();
});

test('falsey compiler failures remain explicit and are not retried', async () => {
  for (const error of [null, undefined, false, 0, '']) {
    const f = fixture(), api = await f.create();
    // Throw the exact falsey value from the cache, rather than treating it as absence.
    const key = '@sampled4/sampled3'; f.failures.set(key, error);
    api.requestLocalShadowMethod(2);
    await until(() => api.getLocalShadowStatus().state === 'error');
    assert.equal(api.getLocalShadowStatus().error, String(error));
    const count = f.calls.length;
    api.requestLocalShadowMethod(2); await tick();
    assert.equal(api.publishLocalShadowMethod(true), false); assert.equal(f.calls.length, count);
    await api.stopCompilation();
  }
});

test('disable, abort and dispose drain driver jobs with no late publication', async () => {
  for (const action of ['disable', 'abort', 'dispose']) {
    const controller = new AbortController(), f = fixture(), api = await f.create({signal: controller.signal});
    const hold = deferred(); f.holds.set('@sampled4/sampled3', hold);
    api.requestLocalShadowMethod(2);
    await until(() => f.calls.some(c => c.code.endsWith('@sampled4/sampled3')));
    let drained = false, close;
    if (action === 'disable') api.requestLocalShadowMethod(null);
    if (action === 'abort') controller.abort();
    if (action !== 'disable') close = api.stopCompilation().then(() => { drained = true; });
    await tick(); assert.equal(drained, false);
    assert.equal(api.publishLocalShadowMethod(false), false);
    hold.resolve();
    if (action === 'disable') {
      await until(() => api.getLocalShadowStatus().state === 'prepared');
      assert.equal(api.getLocalShadowStatus().active, 0);
      assert.equal(api.publishLocalShadowMethod(true), true);
      assert.equal(api.getLocalShadowStatus().state, 'disabled');
      assert.ok(!api.pipelines.directLighting.code.includes('@'));
      await api.stopCompilation();
    } else {
      await close;
      assert.equal(drained, true); assert.equal(api.publishLocalShadowMethod(true), false);
      assert.equal(api.getLocalShadowStatus().active, 0);
      assert.equal(api.getLocalShadowStatus().state, 'disposed');
      assert.throws(() => api.requestLocalShadowMethod(3));
    }
  }
});

test('cloud and relief publications follow active method; local publication catches new context and Specular demand', async () => {
  const f = fixture(), api = await f.create();
  const relief = await api.prepareReliefSourceCapability('single-point-v3');
  api.requestLocalShadowMethod(2);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  api.setCloudTransportDemand(true);
  await until(() => api.getCloudTransportStatus().state === 'prepared');
  assert.equal(api.publishCloudTransport(), true);
  assert.equal(api.getLocalShadowStatus().active, 0);
  assert.match(api.pipelines.directLighting.code, /clouds:directLighting@hard\/single$/);
  assert.equal(api.publishLocalShadowMethod(true), false, 'old clear target cannot publish');
  await relief.whenReady(); relief.commit(); relief.dispose();
  assert.equal(api.reliefSourceCapability, 'single-point-v3');
  assert.match(api.pipelines.directLighting.code, /^single-point-v3\/clouds:directLighting@hard\/single$/);
  const hold = deferred(); f.holds.set('specularLighting@sampled4/sampled3', hold);
  api.requestLocalShadowMethod(2, {requiredPasses: ['specular']});
  const reflection = api.compileReflectionPasses({skipGlossy: true, skipIndirect: true});
  await until(() => f.calls.some(c => c.code.includes('specularLighting@sampled4/sampled3')));
  assert.equal(api.publishLocalShadowMethod(true), false);
  assert.equal(api.getLocalShadowStatus().active, 0);
  hold.resolve(); await reflection;
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(api.publishLocalShadowMethod(true), true);
  assert.match(api.pipelines.directLighting.code, /^single-point-v3\/clouds:directLighting@sampled4\/sampled3$/);
  assert.match(api.pipelines.specularLighting.code, /^single-point-v3\/clouds:specularLighting@sampled4\/sampled3$/);
  const back = await api.prepareReliefSourceCapability('regional-v1'); back.commit(); back.dispose();
  assert.match(api.pipelines.directLighting.code, /^regional-v1\/clouds:directLighting@sampled4\/sampled3$/);
  await api.stopCompilation();
});

test('prepared target catches newly requested Specular before any shader/uniform switch', async () => {
  const f = fixture(), api = await f.create();
  api.requestLocalShadowMethod(2);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  const original = api.pipelines.directLighting, hold = deferred();
  f.holds.set('specularLighting@sampled4/sampled3', hold);
  const pending = api.compileReflectionPasses({skipGlossy: true, skipIndirect: true});
  assert.equal(api.publishLocalShadowMethod(true), false);
  await until(() => f.calls.some(c => c.code.includes('specularLighting@sampled4/sampled3')));
  assert.equal(api.pipelines.directLighting, original); assert.equal(api.getLocalShadowStatus().active, 0);
  hold.resolve(); await pending;
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(api.publishLocalShadowMethod(true), true);
  assert.match(api.pipelines.specularLighting.code, /@sampled4\/sampled3$/);
  await api.stopCompilation();
});

test('already prepared cloud/relief targets cannot restore an old method after local publication', async () => {
  const f = fixture(), api = await f.create();
  const tx = await api.prepareReliefSourceCapability('single-point-v3');
  api.setCloudTransportDemand(true);
  await until(() => api.getCloudTransportStatus().state === 'prepared');
  api.requestLocalShadowMethod(3);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(api.publishLocalShadowMethod(true), true);
  assert.equal(api.publishCloudTransport(), false, 'prepared old-method cloud bank cannot publish');
  assert.equal(tx.isReady(), false, 'prepared old-method relief bank cannot publish');
  await tx.whenReady(); tx.commit(); tx.dispose();
  assert.equal(api.getLocalShadowStatus().active, 3);
  assert.match(api.pipelines.directLighting.code, /^single-point-v3\/clouds:directLighting@analytic\/analytic$/);
  await api.stopCompilation();
});

test('real combined source specialization reaches cache only for the two owned leaves', async () => {
  const f = fixture({real: true}), api = await f.create({reliefSourceCapability: 'full', globalRelief: false, worldGeometry: false});
  await api.compileReflectionPasses({skipGlossy: true, skipIndirect: true});
  const initial = f.calls.length;
  api.requestLocalShadowMethod(3);
  await until(() => api.getLocalShadowStatus().state === 'prepared');
  assert.equal(f.calls.length - initial, 2);
  assert.equal(api.publishLocalShadowMethod(true), true);
  assert.ok(!api.pipelines.directLighting.code.includes('if (u.flags0.z < 0.5)'));
  assert.ok(!api.pipelines.specularLighting.code.includes('if (u.flags0.z < 2.5)'));
  await api.stopCompilation();
});

test('both JS registries load the same helper without native runtime activation', () => {
  assert.match(read('env/browser/modules.mjs'), /import '\.\.\/\.\.\/shaders\/webgpu\/local-shadow-method\.js'/);
  const native = read('native/tools/assemble-shaders.mjs');
  assert.match(native, /'shaders\/webgpu\/local-shadow-method\.js'/);
  assert.equal((native.match(/local-shadow-method/g) || []).length, 1);
});
