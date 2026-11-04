import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpecularFrameCapture } from '../rhi/specular-frame-capture.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((yes,no) => { resolve=yes;reject=no; }); return {promise,resolve,reject}; }
function harness({ delayed = false, budget = 4096, validationError = null } = {}) {
  const snapshots = [], events = [], encoder = {};
  const capture = createSpecularFrameCapture({ device: { pushErrorScope() {}, popErrorScope:async()=>validationError }, maxBytes: budget,
    planSnapshot: resources => ({ size: resources.length * 16 }),
    createSnapshot({ resources }) {
      const gate = deferred(); let state = 'planned';
      const owner = { resources, gate, closed: false,
        get state() { return state; },
        encode(actual) { assert.equal(actual, encoder); state = 'encoded'; events.push(resources.some(r => r.id === 'group1:9') ? 'output' : 'inputs'); },
        submitted() { state = 'mapping'; events.push('map');
          return (delayed ? gate.promise : Promise.resolve()).then(() => {
            state = 'complete'; return resources.map(r => ({ id:r.id, descriptor:{kind:r.kind}, parts:[{bytes:new Uint8Array([1,2,3,4])}] }));
          }); },
        async close() { if (state === 'mapping') await gate.promise.catch(()=>{}); owner.closed = true; },
      }; snapshots.push(owner); return owner;
    } });
  const transport = { plan: { width:4, height:3, recordStride: 32, tiles: [{dynamicOffset:0,workgroupsX:1,workgroupsY:1}] },
    schedule: [{id:'stage',readonly:false,depth:1}], resources: [{id:'group2:0',kind:'buffer'}, {id:'group2:1',kind:'buffer'}] };
  const manifest = { schemaVersion:1, recordStride:32, bank:{reliefSourceCapability:'single-point-v3',cloudTransport:false},
    stages:[{id:'stage',code:'exact submitted code',entryPoint:'main',readonly:false,workgroupsZ:1,
      bindGroups:[{entries:[{binding:0},{binding:2}]},{entries:[{binding:0},{binding:9}]},{entries:[{binding:0},{binding:1}]}]}] };
  const bindings = {viewSlot:0,targetGeneration:7,sampler:{id:'group0:2',descriptor:{minFilter:'linear'}},resources:[
    {id:'group0:0',kind:'buffer'},{id:'group1:0',kind:'texture'},{id:'group1:9',kind:'texture'}]};
  const frame = {serial:12,viewSlot:0,viewWidth:4,viewHeight:3,viewOffsetX:0,targetWidth:4,targetHeight:3};
  return {capture,snapshots,events,encoder,transport,manifest,bindings,frame,
    before() {return capture.before({encoder,transport,manifest,bindings,frame});},
    after() {capture.after({encoder,transport});}};
}

test('one request captures exact pre/post boundary, source metadata and all bindings only after submit', async () => {
  const h = harness(); assert.equal(h.snapshots.length,0);
  const result = h.capture.request(); assert.equal(h.capture.request(), result);
  assert.equal(h.before(),true); h.events.push('production stages'); h.after();
  assert.deepEqual(h.events,['inputs','production stages','output']);
  h.manifest.stages[0].code='changed later'; h.transport.plan.tiles[0].workgroupsX=77;
  const completion=h.capture.submitted(h.encoder); const actual=await result; await completion;
  assert.equal(actual.manifest.stages[0].code,'exact submitted code');
  assert.equal(actual.transport.plan.tiles[0].workgroupsX,1);
  assert.equal(actual.frame.serial,12); assert.equal(actual.targetGeneration,7);
  assert.deepEqual(actual.inputs.map(r=>r.id),['group0:0','group1:0','group2:0','group2:1']);
  assert.deepEqual(actual.output.map(r=>r.id),['group1:9']);
  assert.ok(h.snapshots.every(o=>o.closed)); assert.equal(h.capture.getStatus().state,'complete');
  await h.capture.close(); await assert.rejects(h.capture.request(),/closed/);
});

test('missing bindings, source schedule, stereo and combined budget fail before allocating readback', async () => {
  for (const mutate of [h=>h.bindings.resources.pop(),h=>h.manifest.stages[0].workgroupsZ=4,
    h=>h.transport.plan.recordStride=16,h=>h.frame.viewOffsetX=2,h=>h.frame.viewWidth=2,
    h=>h.bindings.viewSlot=1,h=>h.manifest.stages[0].bindGroups[0].entries.push({binding:99})]) {
    const h=harness(); mutate(h); const result=h.capture.request();
    assert.equal(h.before(),false); await assert.rejects(result); await tick(); assert.equal(h.snapshots.length,0);
    await h.capture.close();
  }
  const h=harness({budget:70}), result=h.capture.request(); assert.equal(h.before(),false);
  await assert.rejects(result,/budget/); assert.equal(h.snapshots.length,0);
});

test('abort before submit retires copies, and a submitted frame without Specular rejects', async () => {
  for (const encoded of [false,true]) {
    const h=harness(), result=h.capture.request(); if(encoded){h.before();h.after();}
    await h.capture.abort(h.encoder,Error('discarded encoder')); await assert.rejects(result,/discarded/);
    assert.ok(h.snapshots.every(o=>o.closed)); assert.ok(!h.events.includes('map'));
  }
  const h=harness(), result=h.capture.request(); await h.capture.submitted(h.encoder);
  await assert.rejects(result,/no eligible/);
});

test('new frames cannot cancel a pending older map; repeated own submission shares completion', async () => {
  const h=harness({delayed:true}), result=h.capture.request(); h.before();h.after();
  const completion=h.capture.submitted(h.encoder);
  assert.equal(h.capture.submitted(h.encoder),completion);
  await h.capture.submitted({newFrame:true}); assert.equal(h.capture.getStatus().state,'mapping');
  h.capture.cancel(Error('a later stereo frame'), {newFrame:true});
  await h.capture.abort({newFrame:true}); assert.equal(h.capture.getStatus().state,'mapping');
  for(const owner of h.snapshots)owner.gate.resolve();
  await result;await completion; assert.ok(h.snapshots.every(o=>o.closed));
});

test('cancelled multi-view and close during mapping drain both siblings before retiring', async () => {
  for(const close of [false,true]) {
    const h=harness({delayed:true}), result=h.capture.request(); h.before();h.after();
    if(!close)h.capture.cancel(Error('second view'));
    assert.ok(h.snapshots.every(o=>!o.closed));
    const completion=h.capture.submitted(h.encoder);
    const retirement=close?h.capture.close():Promise.resolve();
    h.snapshots[0].gate.reject(Error('first map failed')); await tick();
    assert.ok(h.snapshots.every(o=>!o.closed),'pending sibling must remain alive');
    h.snapshots[1].gate.resolve();
    await assert.rejects(result,/first map failed/); await assert.rejects(completion,/first map failed/); await retirement;
    assert.ok(h.snapshots.every(o=>o.closed));
  }
});

test('successful maps cannot certify a frame rejected by GPU validation', async () => {
  const h=harness({validationError:{message:'binding mismatch'}}), result=h.capture.request(); h.before();h.after();
  const completion=h.capture.submitted(h.encoder);
  await assert.rejects(result,/GPU validation: binding mismatch/);
  await assert.rejects(completion,/GPU validation: binding mismatch/);
  assert.ok(h.snapshots.every(o=>o.closed));
});
