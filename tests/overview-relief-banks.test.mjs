import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {createTransmissionPreparation} from '../rhi/transmission-preparation.mjs';
import {createReliefPreparationLease} from '../rhi/relief-preparation-lease.mjs';
const actual = await loadRayTransport('glass');
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture() {
  let now = 0;
  const calls = [], holds = new Map(), failures = new Map();
  const stages = { direct: actual.manifest.DIRECT_TRANSPORT_STAGES,
    glass: actual.manifest.getGlassTransportStages({ primaryWater: false }),
    specular: actual.manifest.SPECULAR_TRANSPORT_STAGES, glossy: actual.manifest.GLOSSY_TRANSPORT_STAGES };
  const code = (p, id) => `${p.reliefSourceCapability}/${p.cloudTransport ? 'clouds' : 'clear'}:${id}`;
  const graph = (name, p) => ({ manifest: { bytesPerPixel: 16 },
    files: Object.fromEntries(stages[name].map(stage => [stage.file, code(p, stage.id)])) });
  const window = { EngineShaderChunks: { webgpuRay: actual.ray }, EngineReflectionDemand: { foldColorPasses: ids => ids },
    EngineReliefPreparationLease: {create:createReliefPreparationLease},
    EngineTransmissionPreparation: {create:createTransmissionPreparation},
    EngineRayPassManifest: { ...actual.manifest,
      buildRayPassWGSL: (_ray, id, p) => code(p, id),
      ...Object.fromEntries(['direct', 'glass', 'specular', 'glossy'].map(name =>
        [`build${name[0].toUpperCase() + name.slice(1)}TransportWGSL`, (_ray, p) => graph(name, p)])),
    } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'),
    { window, GPUShaderStage: { COMPUTE: 4 }, console: { info() {} }, performance: { now: () => now } });
  const device = { createBindGroupLayout: x => x, createPipelineLayout: x => x };
  const create = options => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, primaryTransmission: true,
    cloudTransport: false, sceneBuffers: {}, sceneTextures: {}, reliefSourceCapability: 'overview-v1',
    pipelineCache: { async getCompute(_device, descriptor) {
      descriptor.assertOpen(); calls.push(descriptor.code);
      if (holds.has(descriptor.code)) await holds.get(descriptor.code).promise;
      descriptor.assertOpen();
      if (failures.has(descriptor.code)) throw failures.get(descriptor.code);
      return { code: descriptor.code };
    } }, ...options });
  return { create, calls, holds, failures, setTime(value) { now = value; } };
}
async function eventually(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await flush(); }
  assert.fail('Bounded preparation did not settle');
}

test('source preparation exposes immutable leaf stages and retains wall time after readiness', async () => {
  const f = fixture(), api = await f.create({ reliefSourceCapability: 'single-point-v3' });
  const hold = deferred(); f.holds.set('point-pair-v3-v4/clear:trace', hold);
  f.setTime(10);
  const pending = api.prepareReliefSourceCapability('point-pair-v3-v4');
  await eventually(() => f.calls.includes('point-pair-v3-v4/clear:trace'));
  const before = api.getReliefSourceStatus().preparation;
  assert.ok(Object.isFrozen(before));
  const trace = before.find(row => row.id === 'trace');
  assert.ok(Object.isFrozen(trace)); assert.equal(trace.state, 'preparing');
  assert.equal(trace.startedAt, 10); assert.equal(trace.queueMs, 0);
  assert.equal(trace.preparationMs, null);
  assert.equal(api.getReliefSourceStatus().preparation, before);
  f.setTime(47); hold.resolve(); const tx = await pending;
  const completed = api.getReliefSourceStatus().preparation.find(row => row.id === 'trace');
  assert.equal(completed.state, 'ready'); assert.equal(completed.preparationMs, 37);
  assert.equal(completed.durationMs, 37); assert.equal(trace.state, 'preparing');
  tx.commit(); tx.dispose();
  assert.equal(api.getReliefSourceStatus().preparation.find(row => row.id === 'trace'), completed);
  await api.stopCompilation();
});

test('failed source leaf stays named without swallowing the original failure', async () => {
  const f = fixture(), api = await f.create({ reliefSourceCapability: 'single-point-v3' });
  const error = new Error('fixture pipeline failure');
  f.failures.set('point-pair-v3-v4/clear:trace', error);
  await assert.rejects(api.prepareReliefSourceCapability('point-pair-v3-v4'), value => value === error);
  const status = api.getReliefSourceStatus();
  assert.equal(status.state, 'error');
  assert.equal(status.preparation.find(row => row.id === 'trace').state, 'error');
  await api.stopCompilation();
});

test('explicit source cancellation remains distinct from a compiler error', async () => {
  const f = fixture(), api = await f.create({ reliefSourceCapability: 'single-point-v3' });
  const error = Object.assign(new Error('source no longer needed'), { code: 'AIR_RELIEF_PREPARATION_CANCELLED' });
  f.failures.set('single-point-v3/clear:outputDof', error);
  await assert.rejects(api.ensureOutputDof(), value => value === error);
  assert.equal(api.getReliefSourceStatus().preparation.find(row => row.id === 'outputDof').state, 'cancelled');
  assert.equal(api.getReliefSourceStatus().error, null);
  await api.stopCompilation();
});

test('obsolete queued source request cancels before the first GPU leaf without poisoning fallback',async()=>{
  const f=fixture(),api=await f.create({lazyPrimaryTransmission:true}),abort=new AbortController();
  const prepared=api.prepareReliefSourceCapability('full',{signal:abort.signal});
  const rejected=assert.rejects(prepared,e=>e==='obsolete');
  await flush();abort.abort('obsolete');await rejected;
  api.observeTransmission(false);await api.stopCompilation();
  assert.equal(f.calls.some(code=>code.startsWith('full/')),false);
  assert.equal(api.reliefSourceCapability,'overview-v1');
  assert.equal(api.getReliefSourceStatus().error,null);
});

test('single/pair source banks are reused on return without retaining the slower pair in a v3-only scene',async()=>{
  const f=fixture(),api=await f.create({reliefSourceCapability:'single-point-v3'});
  const pair=await api.prepareReliefSourceCapability('point-pair-v3-v4');pair.commit();pair.dispose();
  assert.equal(api.reliefSourceCapability,'point-pair-v3-v4');const compiled=f.calls.length;
  const back=await api.prepareReliefSourceCapability('single-point-v3');back.commit();back.dispose();
  assert.equal(api.reliefSourceCapability,'single-point-v3');assert.equal(f.calls.length,compiled);
  const again=await api.prepareReliefSourceCapability('point-pair-v3-v4');again.commit();again.dispose();
  assert.equal(api.reliefSourceCapability,'point-pair-v3-v4');assert.equal(f.calls.length,compiled);
  await api.stopCompilation();
});

test('regional source retains overview compatibility and upgrades details only at atomic commit',async()=>{
  const f=fixture(),api=await f.create({reliefSourceCapability:'regional-v1'});
  const count=f.calls.length;
  const overview=await api.prepareReliefSourceCapability('overview-v1');overview.commit();overview.dispose();
  assert.equal(api.reliefSourceCapability,'regional-v1');assert.equal(f.calls.length,count);
  for(const capability of ['single-point-v3','point-pair-v3-v4']){
    const hold=deferred();f.holds.set(capability+'/clear:trace',hold);
    const pending=api.prepareReliefSourceCapability(capability);
    await eventually(()=>f.calls.includes(capability+'/clear:trace'));
    assert.equal(api.reliefSourceCapability,'regional-v1');hold.resolve();
    const tx=await pending;assert.equal(api.reliefSourceCapability,'regional-v1');
    tx.commit();assert.equal(api.reliefSourceCapability,capability);tx.dispose();
    const back=await api.prepareReliefSourceCapability('regional-v1');back.commit();back.dispose();
    assert.equal(api.reliefSourceCapability,'regional-v1');
  }
  const prior=f.calls.length;
  const cached=await api.prepareReliefSourceCapability('single-point-v3');cached.commit();cached.dispose();
  assert.equal(f.calls.length,prior);
  await api.stopCompilation();
});

test('prepared regional source catches late cloud/reflection/DOF demand before publication',async()=>{
  const f=fixture(),api=await f.create();
  const tx=await api.prepareReliefSourceCapability('regional-v1');
  api.setCloudTransportDemand(true);
  await api.compileReflectionPasses({skipGlossy:false,skipIndirect:false});await api.ensureOutputDof();
  assert.equal(tx.isReady(),false);await tx.whenReady();assert.equal(tx.isReady(),true);
  assert.equal(api.reliefSourceCapability,'overview-v1');tx.commit();
  for(const id of ['trace','glass','specular','glossy','indirect','outputDof'])
    assert.match(api.pipelines[id].code,/^regional-v1\/clouds:/);
  tx.dispose();await api.stopCompilation();
});

test('one cancelled consumer cannot cancel another consumer of the same source bank',async()=>{
  const f=fixture(),api=await f.create(),hold=deferred(),abort=new AbortController();
  f.holds.set('full/clear:trace',hold);
  const a=api.prepareReliefSourceCapability('full',{signal:abort.signal});
  const rejected=assert.rejects(a,e=>e===0);
  const b=api.prepareReliefSourceCapability('full');
  await eventually(()=>f.calls.includes('full/clear:trace'));
  abort.abort(0);await rejected;hold.resolve();const tx=await b;tx.commit();
  assert.equal(api.reliefSourceCapability,'full');
  assert.equal(f.calls.filter(c=>c==='full/clear:trace').length,1);
  tx.dispose();await api.stopCompilation();
});

test('new interest can join after the last old consumer cancelled but before the started compiler drains',async()=>{
  const f=fixture(),api=await f.create(),hold=deferred(),abort=new AbortController();
  f.holds.set('full/clear:trace',hold);
  const old=api.prepareReliefSourceCapability('full',{signal:abort.signal});
  const rejected=assert.rejects(old,e=>e==='old');
  await eventually(()=>f.calls.includes('full/clear:trace'));
  abort.abort('old');await rejected;
  const next=api.prepareReliefSourceCapability('full');hold.resolve();
  const tx=await next;tx.commit();assert.equal(api.reliefSourceCapability,'full');
  assert.equal(f.calls.filter(c=>c==='full/clear:trace').length,1);
  tx.dispose();await api.stopCompilation();
});

test('last cancelled consumer drains started leaf but skips remaining families and can resume cached work',async()=>{
  const f=fixture(),api=await f.create(),hold=deferred(),abort=new AbortController();
  f.holds.set('full/clear:trace',hold);
  const prepared=api.prepareReliefSourceCapability('full',{signal:abort.signal});
  const rejected=assert.rejects(prepared,e=>e==='returned');
  await eventually(()=>f.calls.includes('full/clear:trace'));
  abort.abort('returned');await rejected;hold.resolve();
  for(let i=0;i<10;i++)await flush();
  assert.equal(f.calls.some(c=>c==='full/clear:directPrepare'),false);
  assert.equal(api.getReliefSourceStatus().state,'unrequested');assert.equal(api.getReliefSourceStatus().error,null);
  const tx=await api.prepareReliefSourceCapability('full');
  assert.equal(f.calls.filter(c=>c==='full/clear:trace').length,1);tx.commit();tx.dispose();await api.stopCompilation();
});

test('request abort forbids publication but permits atomic rollback after an already committed source',async()=>{
  const f=fixture(),api=await f.create(),abort=new AbortController();
  const tx=await api.prepareReliefSourceCapability('full',{signal:abort.signal});tx.commit();
  abort.abort('obsolete');assert.throws(()=>tx.isReady(),e=>e==='obsolete');
  tx.rollback();assert.equal(api.reliefSourceCapability,'overview-v1');tx.dispose();await api.stopCompilation();
});

test('single-point detailed bank publishes explicitly, tracks clouds and falls back for overview incompatibility',async()=>{
  const f=fixture(),api=await f.create();
  const detailed=await api.prepareReliefSourceCapability('single-point-v3');
  assert.equal(api.reliefSourceCapability,'overview-v1');
  assert.equal(api.getReliefSourceStatus().requested,'single-point-v3');
  detailed.commit();assert.equal(api.reliefSourceCapability,'single-point-v3');
  assert.match(api.pipelines.trace.code,/^single-point-v3\/clear:/);
  api.setCloudTransportDemand(true);
  const same=await api.prepareReliefSourceCapability('single-point-v3');
  assert.equal(same.isReady(),true);same.commit();assert.equal(api.cloudTransport,true);
  const overview=await api.prepareReliefSourceCapability('overview-v1');
  overview.commit();assert.equal(api.reliefSourceCapability,'full');
  assert.equal(detailed.isReady(),true);assert.throws(()=>detailed.commit(),/already committed/);
  for(const tx of [detailed,same,overview])tx.dispose();await api.stopCompilation();
});

test('stale detailed preparation cannot downgrade a later full publication; failures stay capability-local',async()=>{
  const f=fixture(),api=await f.create();
  f.failures.set('single-point-v3/clear:trace',0);
  await assert.rejects(api.prepareReliefSourceCapability('single-point-v3'),e=>e===0);
  const full=await api.prepareReliefSourceCapability('full');full.commit();
  const detailed=await api.prepareReliefSourceCapability('single-point-v3');
  assert.equal(detailed.commit(),false);assert.equal(api.reliefSourceCapability,'full');
  detailed.dispose();full.dispose();await api.stopCompilation();
});

test('prepared detailed token catches growing reflected/DOF/cloud demand before commit',async()=>{
  const f=fixture(),api=await f.create();
  const detailed=await api.prepareReliefSourceCapability('single-point-v3');
  api.setCloudTransportDemand(true);
  await api.compileReflectionPasses({skipGlossy:false,skipIndirect:false});await api.ensureOutputDof();
  assert.equal(detailed.isReady(),false);await detailed.whenReady();
  assert.equal(detailed.isReady(),true);detailed.commit();
  for(const id of ['trace','glass','specular','glossy','indirect','outputDof'])assert.match(api.pipelines[id].code,/^single-point-v3\/clouds:/);
  detailed.dispose();await api.stopCompilation();
});

test('prepared full bank never publishes from compiler callback; explicit commit/rollback preserves old graph', async () => {
  const f = fixture(), api = await f.create();
  const old = api.pipelines.trace;
  const tx = await api.prepareReliefSourceCapability('full');
  assert.equal(api.reliefSourceCapability, 'overview-v1'); assert.equal(api.pipelines.trace, old);
  assert.equal(tx.isReady(), true); assert.equal(api.getReliefSourceStatus().state, 'prepared');
  assert.equal(tx.commit(), true); assert.equal(api.reliefSourceCapability, 'full');
  assert.match(api.pipelines.trace.code, /^full\//);
  assert.throws(() => tx.commit(), /already committed/);
  tx.rollback(); assert.equal(api.reliefSourceCapability, 'overview-v1'); assert.equal(api.pipelines.trace, old);
  tx.dispose(); assert.throws(() => tx.isReady(), /closed/); await api.stopCompilation();
});

test('full cohort catches growing reflection, DOF and cloud demand before explicit publication', async () => {
  const f = fixture(), api = await f.create(), hold = deferred();
  f.holds.set('full/clear:trace', hold);
  const prepared = api.prepareReliefSourceCapability('full');
  await eventually(() => f.calls.includes('full/clear:trace'));
  api.setCloudTransportDemand(true);
  const reflection = api.compileReflectionPasses({ skipGlossy: false, skipIndirect: false });
  const dof = api.ensureOutputDof();
  assert.equal(api.reliefSourceCapability, 'overview-v1'); hold.resolve();
  const tx = await prepared; await reflection; await dof;
  await eventually(() => tx.isReady()); tx.commit();
  assert.equal(api.reliefSourceCapability, 'full'); assert.equal(api.cloudTransport, true);
  assert.equal(api.hasReflectionPasses(), true);
  for (const id of ['trace', 'direct', 'glass', 'specular', 'glossy', 'indirect', 'outputDof']) {
    assert.match(api.pipelines[id].code, /^full\/clouds:/, id);
  }
  tx.dispose(); await api.stopCompilation();
});

test('post-preparation demand invalidates readiness without publishing incomplete target', async () => {
  const f = fixture(), api = await f.create(), tx = await api.prepareReliefSourceCapability('full');
  const optional = api.compilePass('glossy');
  assert.equal(tx.isReady(), false); assert.throws(() => tx.commit(), /pending/);
  assert.equal(api.reliefSourceCapability, 'overview-v1');
  await optional; await eventually(() => tx.isReady()); tx.commit();
  assert.match(api.pipelines.glossy.code, /^full\//); tx.dispose(); await api.stopCompilation();
});

test('full active graph never downgrades for overview packets and default capability stays full', async () => {
  const f = fixture(), api = await f.create({ reliefSourceCapability: 'full' }), before = f.calls.length;
  for (const capability of ['overview-v1', 'full']) {
    const tx = await api.prepareReliefSourceCapability(capability);
    assert.equal(tx.isReady(), true); assert.equal(tx.commit(), false); tx.dispose();
  }
  assert.equal(f.calls.length, before); assert.equal(api.reliefSourceCapability, 'full'); await api.stopCompilation();
});

test('falsey compilation failure stays explicit without auto retry or partial publication', async () => {
  const f = fixture(), api = await f.create(); f.failures.set('full/clear:trace', 0);
  await assert.rejects(api.prepareReliefSourceCapability('full'), reason => reason === 0);
  assert.equal(api.getReliefSourceStatus().state, 'error'); assert.equal(api.reliefSourceCapability, 'overview-v1');
  const before = f.calls.length;
  await assert.rejects(api.prepareReliefSourceCapability('full'), reason => reason === 0);
  assert.equal(f.calls.length, before); await api.stopCompilation();
});

test('shutdown drains the same pending compiler and prevents late full-capability publication', async () => {
  const f = fixture(), api = await f.create(), hold = deferred();
  f.holds.set('full/clear:trace', hold);
  const prepared = api.prepareReliefSourceCapability('full');
  const rejected = assert.rejects(prepared, /disposed/);
  await eventually(() => f.calls.includes('full/clear:trace'));
  let drained = false; const stopped = api.stopCompilation().then(() => { drained = true; });
  await flush(); assert.equal(drained, false); hold.resolve(); await stopped; await rejected;
  assert.equal(api.reliefSourceCapability, 'overview-v1');
});

test('relief history publication requires a real packet and is consumed only once', async () => {
  const f = fixture(), api = await f.create({ reliefSourceCapability: 'full' });
  assert.equal(api.needsReliefRealFrame(), false); api.markReliefPublication();
  assert.equal(api.needsReliefRealFrame(), true);
  assert.throws(() => api.consumeReliefPublication(false), /real scene packet/);
  assert.equal(api.needsReliefRealFrame(), true);
  assert.equal(api.consumeReliefPublication(true), true);
  assert.equal(api.consumeReliefPublication(true), false); await api.stopCompilation();
});

test('full cohort waits outside the compiler until an actual first observation; negative result preserves full demand', async () => {
  const f=fixture(),api=await f.create({lazyPrimaryTransmission:true});
  const prepared=api.prepareReliefSourceCapability('full');
  await flush(); await flush();
  assert.equal(f.calls.some(code=>code.startsWith('full/')),false);
  assert.equal(api.getReliefSourceStatus().state,'queued');
  assert.equal(api.getReliefSourceStatus().waitingFor,'first-transmission-observation');
  api.observeTransmission(false);
  const tx=await prepared; assert.equal(tx.isReady(),true);
  assert.equal(api.getTransmissionStatus().requestedBy,null);
  tx.commit(); assert.equal(api.reliefSourceCapability,'full'); tx.dispose();await api.stopCompilation();
});

test('visible Glass and complete reflection families finish before speculative full-bank leaves', async()=>{
  const f=fixture(),api=await f.create({lazyPrimaryTransmission:true});
  const prepared=api.prepareReliefSourceCapability('full');
  const reflection=api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
  const glass=api.observeTransmission(true);
  await Promise.all([reflection,glass]);
  const tx=await prepared;
  const firstFull=f.calls.findIndex(code=>code.startsWith('full/'));
  const lastVisible=f.calls.reduce((last,code,i)=>code.startsWith('overview-v1/')?i:last,-1);
  assert.ok(firstFull>lastVisible,JSON.stringify(f.calls));
  assert.equal(api.getTransmissionStatus().requestedBy,'primary-hit');
  tx.dispose();await api.stopCompilation();
});

test('unknown/error fallback requests original Glass before allowing queued full source work',async()=>{
  const f=fixture(),api=await f.create({lazyPrimaryTransmission:true});
  const prepared=api.prepareReliefSourceCapability('full');
  const glass=api.requestTransmission('observer-error'); await glass;
  const tx=await prepared;
  const firstFull=f.calls.findIndex(code=>code.startsWith('full/'));
  assert.ok(firstFull>f.calls.indexOf('overview-v1/clear:glassCompose'));
  assert.equal(api.getTransmissionStatus().requestedBy,'observer-error');
  tx.dispose();await api.stopCompilation();
});

test('menu shutdown releases a full cohort waiting for first observation without starting its compiler',async()=>{
  const f=fixture(),api=await f.create({lazyPrimaryTransmission:true});
  const prepared=api.prepareReliefSourceCapability('full');
  const rejected=assert.rejects(prepared,/disposed/);
  await flush();await api.stopCompilation();await rejected;
  assert.equal(f.calls.some(code=>code.startsWith('full/')),false);
});

test('default scheduling keeps leased point-pair trace behind the active optional reflection chain', async () => {
  const f = fixture(), api = await f.create({ reliefSourceCapability: 'single-point-v3' });
  const glassHold = deferred();
  f.holds.set('single-point-v3/clear:glassPrepare', glassHold);
  const pair = api.prepareReliefSourceCapability('point-pair-v3-v4');
  const reflection = api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
  await eventually(() => f.calls.includes('single-point-v3/clear:glassPrepare'));
  glassHold.resolve();
  await eventually(() => f.calls.includes('single-point-v3/clear:glassExpand'));
  const expandIdx = f.calls.indexOf('single-point-v3/clear:glassExpand');
  const traceBeforeReflection = f.calls.indexOf('point-pair-v3-v4/clear:trace');
  assert.ok(traceBeforeReflection < 0 || traceBeforeReflection > expandIdx);
  await reflection;
  await pair;
  assert.ok(f.calls.includes('point-pair-v3-v4/clear:trace'));
  await api.stopCompilation();
});

test('rocket relief compile fairness skips cancelled queued point-pair lease at fairness selection', async () => {
  const f = fixture(), api = await f.create({
    reliefSourceCapability: 'single-point-v3',
    rocketReliefCompileFairnessQA: true,
  });
  const glassHold = deferred(), abort = new AbortController();
  f.holds.set('single-point-v3/clear:glassPrepare', glassHold);
  const pair = api.prepareReliefSourceCapability('point-pair-v3-v4', { signal: abort.signal });
  const rejected = assert.rejects(pair, e => e === 'obsolete');
  const reflection = api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
  await eventually(() => f.calls.includes('single-point-v3/clear:glassPrepare'));
  assert.equal(f.calls.includes('point-pair-v3-v4/clear:trace'), false);
  abort.abort('obsolete');
  glassHold.resolve();
  await eventually(() => f.calls.includes('single-point-v3/clear:glassExpand'));
  const expandIdx = f.calls.indexOf('single-point-v3/clear:glassExpand');
  const traceBeforeReflectionDone = f.calls.indexOf('point-pair-v3-v4/clear:trace');
  assert.ok(traceBeforeReflectionDone < 0 || traceBeforeReflectionDone > expandIdx);
  await reflection;
  await rejected;
  await api.stopCompilation();
});

test('rocket relief compile fairness QA interleaves still-live leased point-pair trace between reflection compiler leaves', async () => {
  const f = fixture(), api = await f.create({
    reliefSourceCapability: 'single-point-v3',
    rocketReliefCompileFairnessQA: true,
  });
  const glassHold = deferred(), traceHold = deferred();
  f.holds.set('single-point-v3/clear:glassPrepare', glassHold);
  f.holds.set('point-pair-v3-v4/clear:trace', traceHold);
  const pair = api.prepareReliefSourceCapability('point-pair-v3-v4');
  const reflection = api.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
  await eventually(() => f.calls.includes('single-point-v3/clear:glassPrepare'));
  assert.equal(f.calls.includes('point-pair-v3-v4/clear:trace'), false);
  glassHold.resolve();
  await eventually(() => f.calls.includes('point-pair-v3-v4/clear:trace'));
  const traceIdx = f.calls.indexOf('point-pair-v3-v4/clear:trace');
  const expandIdx = f.calls.indexOf('single-point-v3/clear:glassExpand');
  assert.ok(expandIdx < 0 || traceIdx < expandIdx);
  traceHold.resolve();
  await pair;
  await reflection;
  await api.stopCompilation();
});
