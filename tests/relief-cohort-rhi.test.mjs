import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { assertOverviewReliefPacket, assertParentFineReliefPacket, assertSinglePointReliefPacket, selectReliefSourceCapability } from '../engine/terrain/relief-source-capability.mjs';
const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const method = source.slice(source.indexOf('      prepareGlobalRelief('), source.indexOf('      needsReliefRealFrame()'));
const qualificationOwner=source.slice(source.indexOf('    const outwardParams ='),source.indexOf('    let gpuTimer =',source.indexOf('    const outwardParams =')));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(capability = 'overview-v1', { outward=false } = {}) {
  const events = [], pending = deferred(); let ready = true;
  const oldGroups = [{ old: 0 }, { old: 1 }], oldBuffer = {}, nextBuffer = {};
  const context = { Float32Array, Object, Error, AggregateError, URLSearchParams, planetMeshAggregate:false,planetBindingTransaction:null,
    invalidatePrimarySeedSource() {},
    location:{hostname:'localhost',search:outward?'?framePerf=1&solarSkyCompare=1&solarSkyVariant=outward-components':''},disposed: false, encoder: null,
    reliefSourcePolicy: capability === 'point-pair-v3-v4' ? 'point-pair' : capability === 'parent-fine-v1' ? 'parent-fine' : 'legacy',
    checkOpen() { if (context.disposed) throw Error('Renderer disposed'); },
    mutableRigidResources() { if (context.disposed || context.encoder) throw Error('Renderer not idle'); },
    window: { EngineReliefSourceCapability: { assertOverviewReliefPacket, assertParentFineReliefPacket, assertSinglePointReliefPacket, selectReliefSourceCapability } },
    uniformBuffers: [{ eye: 0 }, { eye: 1 }], proSceneBindGroups: oldGroups,
    sceneBuffers: {
      globalReliefBuffer: oldBuffer,
      validateGlobalReliefPacket(packet) { events.push('validate'); if (packet[1] !== 1) throw Error('Invalid packet'); },
      prepareGlobalRelief(packet) {
        events.push(['allocate', Array.from(packet)]);
        return { buffer: nextBuffer,
          commit() { events.push('data-commit'); context.sceneBuffers.globalReliefBuffer = nextBuffer; },
          rollback() { events.push('data-rollback'); context.sceneBuffers.globalReliefBuffer = oldBuffer; },
          dispose() { events.push('data-dispose'); } };
      },
    },
    proPipelines: { reliefSourceCapability: capability,
      prepareReliefSourceCapability(value) { events.push(['prepare-source', value]); return pending.promise; },
      createSceneBindGroup(uniform, buffer) { return { uniform, buffer }; },
      markReliefPublication() { events.push('history'); },
      setSolarOutwardPacketQualified(value){events.push(['qualified',value]);context.publishedQualification=value;},
    },
  };
  const sourceTx = { isReady: () => ready, whenReady: async () => {},
    commit() { events.push('source-commit'); context.proPipelines.reliefSourceCapability = 'full'; },
    rollback() { events.push('source-rollback'); context.proPipelines.reliefSourceCapability = capability; },
    dispose() { events.push('source-dispose'); } };
  context.window.EngineOutwardComponentsPacket={qualify(packet){events.push('qualify');return Object.freeze({qualified:packet[14]===1,reason:'unit producer gate'});}};
  vm.runInNewContext(`${qualificationOwner}\nthis.getQualification=()=>outwardPacketQualification;this.prepare=({${method}}).prepareGlobalRelief;`, context);
  return { context, events, pending, sourceTx, oldGroups, oldBuffer, nextBuffer,
    setReady: value => { ready = value; } };
}
const fullPacket = () => new Float32Array([3, 1, 4, 2, -5, 10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const overviewPacket = () => { const p = new Float32Array(24); p.set([1, 1, 4, 2, -5, 10, 1, 0, 0]); return p; };
const singlePointPacket=()=>{
  const p=new Float32Array(73),d=24;p.set([3,1,4,2,-5,10,2,1,2]);p[15]=d;
  p[d]=1;p[d+2]=d+40;p[d+3]=2;p[d+11]=3;p[d+15]=3;p[d+32]=1;p[d+33]=3855;p[d+36]=100;return p;
};
const pointPairPacket=()=>{
  const actor=singlePointPacket(),p=new Float32Array(actor.length+49),d=actor[15],c=actor.length;
  p.set(actor);p.set(actor.subarray(d),c);p[0]=4;p[c+2]=c+40;
  p[d+37]=c;p[d+38]=1;p[d+39]=p[d+3];return p;
};
const parentFinePacket=()=>{
  const p=new Float32Array(24+602*602);p.set([1,1,4,2,-5,10,2,0,0,24,602,35,12,.5,10800,0]);return p;
};

test('outward QA qualification follows uploaded snapshot commit/rollback, never preparation alone',()=>{
  const f=fixture('full',{outward:true}),packet=fullPacket();packet[14]=1;
  const tx=f.context.prepare(packet);assert.equal(f.context.getQualification().qualified,false);
  packet[14]=0;tx.commit();assert.equal(f.context.publishedQualification,true);
  assert.equal(f.events.find(e=>Array.isArray(e)&&e[0]==='allocate')[1][14],1,'qualification describes already uploaded bytes, not later caller mutation');
  tx.rollback();assert.equal(f.context.getQualification().qualified,false);assert.equal(f.context.publishedQualification,false);tx.dispose();
});

test('unqualified publication revokes old outward permission and rollback restores exactly the previous permission',()=>{
  const f=fixture('full',{outward:true}),qualified=fullPacket();qualified[14]=1;
  const first=f.context.prepare(qualified);first.commit();first.dispose();
  assert.equal(f.context.publishedQualification,true);
  const second=f.context.prepare(fullPacket());second.commit();assert.equal(f.context.publishedQualification,false);
  second.rollback();assert.equal(f.context.publishedQualification,true);second.dispose();
});

test('parent-fine policy publishes owned fine bytes and both eyes only after the new bank is ready',async()=>{
  const f=fixture();f.context.reliefSourcePolicy='parent-fine';const packet=parentFinePacket();
  const pending=f.context.prepare(packet);packet[0]=99;
  assert.deepEqual(f.events,['validate',['prepare-source','parent-fine-v1']]);
  f.sourceTx.commit=()=>{f.events.push('source-commit');f.context.proPipelines.reliefSourceCapability='parent-fine-v1';};
  f.pending.resolve(f.sourceTx);const tx=await pending;
  f.setReady(false);assert.throws(()=>tx.commit(),/pending/);
  assert.equal(f.events.some(e=>Array.isArray(e)&&e[0]==='allocate'),false);
  f.setReady(true);tx.commit();
  assert.equal(f.events.find(e=>Array.isArray(e)&&e[0]==='allocate')[1][0],1);
  assert.ok(f.context.proSceneBindGroups.every(g=>g.buffer===f.nextBuffer));
  assert.ok(f.events.indexOf('source-commit')<f.events.indexOf('data-commit'));
  tx.rollback();assert.equal(f.context.proSceneBindGroups,f.oldGroups);assert.equal(f.context.sceneBuffers.globalReliefBuffer,f.oldBuffer);
  tx.dispose();
});

test('active fine-parent keeps compatible revisions but requests full for point and second-window data',async()=>{
  const f=fixture('parent-fine-v1'),fine=parentFinePacket(),tx=f.context.prepare(fine);
  assert.equal(typeof tx.then,'undefined');tx.commit();tx.dispose();
  assert.equal(f.events.some(e=>Array.isArray(e)&&e[0]==='prepare-source'),false);
  for(const p of [singlePointPacket(),pointPairPacket(),(()=>{const p=parentFinePacket();p[0]=2;return p;})()]){
    const g=fixture('parent-fine-v1'),pending=g.context.prepare(p);
    assert.deepEqual(g.events,['validate',['prepare-source','full']]);g.pending.resolve(g.sourceTx);
    const full=await pending;full.commit();assert.equal(g.context.proPipelines.reliefSourceCapability,'full');
    assert.ok(g.context.proSceneBindGroups.every(b=>b.buffer===g.nextBuffer));full.dispose();
  }
});

test('direct fine-parent upload rejects incompatible data before GPU write or history publication',()=>{
  const f=fixture('parent-fine-v1');let writes=0;
  f.context.sceneBuffers.uploadGlobalRelief=()=>writes++;
  const start=source.indexOf('      uploadGlobalRelief(packet) {'),end=source.indexOf('      prepareGlobalRelief(',start);
  vm.runInNewContext(`this.upload=({${source.slice(start,end)}}).uploadGlobalRelief;`,f.context);
  f.context.upload(parentFinePacket());assert.equal(writes,1);
  const history=f.events.filter(e=>e==='history').length;
  for(const packet of [overviewPacket(),singlePointPacket(),pointPairPacket()])assert.throws(()=>f.context.upload(packet));
  assert.equal(writes,1);assert.equal(f.events.filter(e=>e==='history').length,history);
});

test('point-pair v3/v4/v3 owns both-eye data without requesting another shader bank',()=>{
  const f=fixture('point-pair-v3-v4');
  f.context.proPipelines.prepareReliefSourceCapability=()=>assert.fail('Unnecessary source upgrade');
  for(const p of [singlePointPacket(),pointPairPacket(),singlePointPacket()]){
    const version=p[0],tx=f.context.prepare(p);assert.equal(typeof tx.then,'undefined');
    p[0]=99;tx.commit();tx.dispose();
    assert.equal(f.context.proPipelines.reliefSourceCapability,'point-pair-v3-v4');
    assert.equal(f.events.filter(e=>Array.isArray(e)&&e[0]==='allocate').at(-1)[1][0],version);
    assert.ok(f.context.proSceneBindGroups.every(g=>g.buffer===f.nextBuffer));
  }
});

test('point-pair policy survives overview startup and unsupported schemas still request full',async()=>{
  const f=fixture();f.context.reliefSourcePolicy='point-pair';
  const pending=f.context.prepare(pointPairPacket());
  assert.deepEqual(f.events,['validate',['prepare-source','point-pair-v3-v4']]);
  f.sourceTx.commit=()=>{f.context.proPipelines.reliefSourceCapability='point-pair-v3-v4';};
  f.pending.resolve(f.sourceTx);const tx=await pending;tx.commit();tx.dispose();
  const g=fixture('point-pair-v3-v4'),p=singlePointPacket();p[p[15]]=2;
  const fallback=g.context.prepare(p);assert.deepEqual(g.events,['validate',['prepare-source','full']]);
  g.pending.resolve(g.sourceTx);(await fallback).dispose();
});

test('adaptive policy chooses the single-point source again after leaving a camera point window',async()=>{
  const f=fixture('single-point-v3');f.context.reliefSourcePolicy='adaptive';
  const initial=f.context.prepare(singlePointPacket());initial.commit();initial.dispose();
  const camera=f.context.prepare(pointPairPacket());
  assert.deepEqual(f.events.filter(e=>Array.isArray(e)&&e[0]==='prepare-source'),[['prepare-source','point-pair-v3-v4']]);
  f.sourceTx.commit=()=>{f.context.proPipelines.reliefSourceCapability='point-pair-v3-v4';};
  f.pending.resolve(f.sourceTx);const cameraTx=await camera;cameraTx.commit();cameraTx.dispose();
  f.sourceTx.commit=()=>{f.context.proPipelines.reliefSourceCapability='single-point-v3';};
  const back=await f.context.prepare(singlePointPacket());back.commit();back.dispose();
  assert.equal(f.context.proPipelines.reliefSourceCapability,'single-point-v3');
  assert.deepEqual(f.events.filter(e=>Array.isArray(e)&&e[0]==='prepare-source'),
    [['prepare-source','point-pair-v3-v4'],['prepare-source','single-point-v3']]);
});

test('RHI forwards request cancellation and abort rejects a deferred commit before buffer allocation',async()=>{
  const f=fixture(),abort=new AbortController();let forwarded;
  f.context.proPipelines.prepareReliefSourceCapability=(_value,options)=>{forwarded=options.signal;return f.pending.promise;};
  const pending=f.context.prepare(fullPacket(),{signal:abort.signal});
  assert.equal(forwarded,abort.signal);f.pending.resolve(f.sourceTx);const tx=await pending;
  abort.abort('stale');assert.throws(()=>tx.commit(),reason=>reason==='stale');
  assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='allocate'));
  tx.dispose();assert.ok(f.events.includes('source-dispose'));
});

test('matching specialized packet abort is enforced even when no source compilation was needed',()=>{
  const f=fixture(),abort=new AbortController(),tx=f.context.prepare(overviewPacket(),{signal:abort.signal});
  abort.abort(0);assert.throws(()=>tx.commit(),reason=>reason===0);
  assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='allocate'));tx.dispose();
});

test('overview upgrade selects single-point from validated owned bytes and keeps both eyes atomic',async()=>{
  const f=fixture(),p=singlePointPacket(),pending=f.context.prepare(p);
  assert.deepEqual(f.events,['validate',['prepare-source','single-point-v3']]);
  p[0]=4;
  f.sourceTx.commit=()=>{f.events.push('source-commit');f.context.proPipelines.reliefSourceCapability='single-point-v3';};
  f.pending.resolve(f.sourceTx);const tx=await pending;tx.commit();
  assert.equal(f.events.find(e=>Array.isArray(e)&&e[0]==='allocate')[1][0],3);
  assert.ok(f.context.proSceneBindGroups.every(g=>g.buffer===f.nextBuffer));tx.dispose();
});

test('single-point active format falls back to full for parent2/v4 and never publishes incompatible bytes directly',async()=>{
  for(const poison of [p=>p[0]=4,p=>p[p[15]]=2]){
    const f=fixture('single-point-v3'),p=singlePointPacket();poison(p);
    const pending=f.context.prepare(p);assert.deepEqual(f.events,['validate',['prepare-source','full']]);
    f.pending.resolve(f.sourceTx);const tx=await pending;tx.commit();assert.equal(f.context.proPipelines.reliefSourceCapability,'full');tx.dispose();
  }
  const f=fixture(),tx=f.context.prepare(overviewPacket());
  f.context.proPipelines.reliefSourceCapability='single-point-v3';
  assert.throws(()=>tx.commit(),/Stale/);assert.ok(!f.events.some(e=>Array.isArray(e)&&e[0]==='allocate'));tx.dispose();
});

test('full default keeps synchronous buffer transaction and marks histories on commit and rollback', () => {
  const f = fixture('full'), tx = f.context.prepare(fullPacket());
  assert.equal(typeof tx.then, 'undefined'); assert.equal(f.events[0][0], 'allocate');
  tx.commit(); assert.equal(f.context.sceneBuffers.globalReliefBuffer, f.nextBuffer);
  assert.equal(f.context.proSceneBindGroups.length, 2);
  assert.ok(f.context.proSceneBindGroups.every(x => x.buffer === f.nextBuffer));
  tx.rollback(); assert.equal(f.context.sceneBuffers.globalReliefBuffer, f.oldBuffer);
  assert.equal(f.context.proSceneBindGroups, f.oldGroups); tx.dispose();
  assert.equal(f.events.filter(x => x === 'history').length, 2);
  assert.ok(!f.events.some(x => Array.isArray(x) && x[0] === 'prepare-source'));
});

test('async source preparation owns packet bytes and never locks GPU data buffers before publication', async () => {
  const f = fixture(), p = fullPacket(), prepared = f.context.prepare(p);
  p[0] = 99; assert.deepEqual(f.events, ['validate', ['prepare-source', 'full']]);
  f.context.encoder = {}; f.pending.resolve(f.sourceTx); const tx = await prepared;
  assert.ok(!f.events.some(x => Array.isArray(x) && x[0] === 'allocate'));
  f.context.encoder = null; f.setReady(false); assert.equal(tx.isReady(), false);
  assert.throws(() => tx.commit(), /pending/);
  f.setReady(true); tx.commit();
  const allocation = f.events.find(x => Array.isArray(x) && x[0] === 'allocate'); assert.equal(allocation[1][0], 3);
  assert.ok(f.events.indexOf('source-commit') < f.events.indexOf('data-commit'));
  assert.equal(f.context.proPipelines.reliefSourceCapability, 'full');
  tx.rollback(); assert.equal(f.context.proPipelines.reliefSourceCapability, 'overview-v1');
  assert.equal(f.context.proSceneBindGroups, f.oldGroups); tx.dispose();
});

test('matching overview prepares synchronously but allocates only at idle commit', () => {
  const f = fixture(), tx = f.context.prepare(overviewPacket());
  assert.equal(typeof tx.then, 'undefined'); assert.deepEqual(f.events, ['validate']);
  tx.commit(); assert.equal(f.context.proPipelines.reliefSourceCapability, 'overview-v1'); tx.dispose();
});

test('allocation/bind failure cannot publish a new shader cohort or leak its transaction', async () => {
  const f = fixture(), prepared = f.context.prepare(fullPacket()); f.pending.resolve(f.sourceTx); const tx = await prepared;
  f.context.proPipelines.createSceneBindGroup = () => { throw Error('bind failed'); };
  assert.throws(() => tx.commit(), /bind failed/);
  assert.equal(f.context.proPipelines.reliefSourceCapability, 'overview-v1');
  assert.equal(f.context.proSceneBindGroups, f.oldGroups);
  assert.ok(f.events.includes('data-dispose')); assert.ok(!f.events.includes('source-commit'));
  tx.dispose(); assert.ok(f.events.includes('source-dispose'));
});

test('scene closure after source preparation disposes token without allocating GPU data', async () => {
  const f = fixture(), prepared = f.context.prepare(fullPacket()); f.context.disposed = true;
  f.pending.resolve(f.sourceTx); await assert.rejects(prepared, /disposed/);
  assert.ok(f.events.includes('source-dispose')); assert.ok(!f.events.some(x => Array.isArray(x) && x[0] === 'allocate'));
});
