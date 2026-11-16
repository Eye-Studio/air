import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrimarySkyViewOwner} from '../rhi/primary-sky-view-owner.mjs';

function fixture(extra = {}) {
  const calls = [], buffers = [], groups = [];
  let failGroup = 0, failEncode = false;
  const queue = {onSubmittedWorkDone() { calls.push(['fence']); return Promise.resolve(); }};
  const device = {
    queue,
    createBuffer(descriptor) {
      calls.push(['buffer',descriptor]);
      const buffer = {descriptor, destroyed:0, destroy() { this.destroyed++; calls.push(['destroy',buffer]); }};
      buffers.push(buffer); return buffer;
    },
    createBindGroup(descriptor) {
      calls.push(['group',descriptor]);
      if (failGroup && calls.filter(c => c[0] === 'group').length === failGroup) throw Error('group failure');
      const group = {descriptor}; groups.push(group); return group;
    },
  };
  const storageLayout = {}, uniformLayout = {}, emptyGroups = [{},{}];
  const config = {device,storageLayout,uniformLayout,emptyGroups,...extra};
  const encoder = () => ({beginComputePass(descriptor) {
    calls.push(['begin',descriptor]);
    return {
      setPipeline(pipeline) { calls.push(['pipeline',pipeline]); },
      setBindGroup(index,group) { calls.push(['bind',index,group]); },
      dispatchWorkgroups(...xyz) { calls.push(['dispatch',...xyz]); if (failEncode) throw Error('encode failure'); },
      end() { calls.push(['end']); },
    };
  }});
  const view = (slot = 0) => ({slot,viewToken:{},sourceToken:{},pipeline:{},sceneGroup:{}});
  return {calls,buffers,groups,queue,device,config,storageLayout,uniformLayout,emptyGroups,encoder,view,
    owner:() => createPrimarySkyViewOwner(config),
    failGroup(n) { failGroup=n; }, failEncode(value) { failEncode=value; }};
}

test('one 16B GPU-only producer, exact binding order and same-encoder acquisition', () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
  owner.beginFrame({});
  const uniform=owner.prepare(encoder,view);
  assert.deepEqual(f.calls.map(c => c[0]),
    ['buffer','group','group','begin','pipeline','bind','bind','bind','bind','dispatch','end']);
  assert.equal(f.buffers[0].descriptor.size,16);
  assert.equal(f.buffers[0].descriptor.usage,128|64);
  assert.equal(f.groups[0].descriptor.layout,f.storageLayout);
  assert.equal(f.groups[1].descriptor.layout,f.uniformLayout);
  for (const group of f.groups) assert.deepEqual(group.descriptor.entries,
    [{binding:0,resource:{buffer:f.buffers[0],offset:0,size:16}}]);
  assert.deepEqual(f.calls.filter(c => c[0] === 'bind').map(c => c.slice(1)),
    [[0,view.sceneGroup],[1,f.emptyGroups[0]],[2,f.emptyGroups[1]],[3,f.groups[0]]]);
  assert.deepEqual(f.calls.find(c => c[0] === 'dispatch'),['dispatch',1,1,1]);
  assert.equal(owner.acquire({...view,encoder}),uniform);
  assert.throws(() => owner.acquire({...view,encoder:f.encoder()}));
  const count=f.calls.length;
  assert.equal(owner.prepare(encoder,{...view}),uniform);
  assert.equal(f.calls.length,count);
  owner.discard();
});

test('two eyes have separate buffers and retained resources without cross-frame validity', () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), left=f.view(0), right=f.view(1);
  const token={}; owner.beginFrame(token);
  const a=owner.prepare(encoder,left), b=owner.prepare(encoder,right);
  assert.notEqual(a,b); assert.equal(f.buffers.length,2);
  assert.notEqual(f.buffers[0],f.buffers[1]);
  assert.equal(owner.acquire({...left,encoder}),a);
  assert.equal(owner.acquire({...right,encoder}),b);
  owner.submitted(); // Mock caller asserts its queue.submit has occurred.
  assert.throws(() => owner.acquire({...left,encoder}));
  owner.beginFrame(token); // Even a reused frame-token identity grants no reuse.
  assert.throws(() => owner.acquire({...left,encoder}));
  assert.equal(owner.prepare(encoder,left),a);
  assert.equal(f.buffers.length,2);
  assert.equal(f.calls.filter(c => c[0] === 'dispatch').length,3);
  assert.throws(() => owner.acquire({...right,encoder})); owner.discard();
});

test('all reuse identities are mandatory and changed slots reject before GPU work', () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
  owner.beginFrame({}); owner.prepare(encoder,view);
  const count=f.calls.length;
  for (const change of [{viewToken:{}},{sourceToken:{}},{pipeline:{}},{sceneGroup:{}}])
    assert.throws(() => owner.prepare(encoder,{...view,...change}));
  assert.throws(() => owner.prepare(f.encoder(),view));
  assert.throws(() => owner.acquire({...view,encoder,viewToken:{}}));
  assert.throws(() => owner.acquire({...view,encoder,sourceToken:{}}));
  assert.equal(f.calls.length,count); owner.discard();
});

test('begin/submit/discard lifecycle never allows stale fallback', () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
  assert.throws(() => owner.prepare(encoder,view));
  assert.throws(() => owner.submitted()); assert.throws(() => owner.discard());
  for (const token of [null,undefined,'frame',1,() => {}]) assert.throws(() => owner.beginFrame(token));
  owner.beginFrame({}); assert.throws(() => owner.beginFrame({}));
  assert.throws(() => owner.acquire({...view,encoder}));
  owner.prepare(encoder,view); assert.throws(() => owner.dispose());
  owner.discard(); assert.throws(() => owner.acquire({...view,encoder}));
  owner.beginFrame({}); assert.throws(() => owner.acquire({...view,encoder})); owner.submitted();
});

test('invalid arguments including sparse empty groups reject before allocation', () => {
  const f=fixture();
  for (const maxViews of [0,5,1.5,NaN,'2']) assert.throws(() => createPrimarySkyViewOwner({...f.config,maxViews}));
  for (const emptyGroups of [[],[{}],Array(2),[{},undefined],[null,{}],{}])
    assert.throws(() => createPrimarySkyViewOwner({...f.config,emptyGroups}));
  for (const change of [{device:null},{storageLayout:null},{uniformLayout:null},
    {device:{...f.device,queue:{}}},{device:{...f.device,createBuffer:null}}])
    assert.throws(() => createPrimarySkyViewOwner({...f.config,...change}));
  const owner=f.owner(), encoder=f.encoder(), view=f.view(); owner.beginFrame({});
  for (const slot of [-1,2,0.5,NaN,'0',undefined]) assert.throws(() => owner.prepare(encoder,{...view,slot}));
  for (const change of [{viewToken:null},{viewToken:'view'},{sourceToken:undefined},
    {pipeline:null},{sceneGroup:null}]) assert.throws(() => owner.prepare(encoder,{...view,...change}));
  assert.throws(() => owner.prepare({},view)); assert.throws(() => owner.prepare(encoder));
  assert.equal(f.calls.length,0); owner.discard();
  for (const maxViews of [1,2,3,4]) {
    const bounded=createPrimarySkyViewOwner({...f.config,maxViews}); bounded.beginFrame({});
    assert.throws(() => bounded.prepare(encoder,{...view,slot:maxViews})); bounded.discard();
  }
});

test('bind group allocation failures roll back buffers and permit fresh preparation', async () => {
  for (const fail of [1,2]) {
    const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
    owner.beginFrame({}); f.failGroup(fail);
    assert.throws(() => owner.prepare(encoder,view),/group failure/);
    assert.equal(f.buffers.length,1); assert.equal(f.buffers[0].destroyed,1);
    assert.throws(() => owner.acquire({...view,encoder}));
    f.failGroup(0); owner.prepare(encoder,view);
    assert.equal(f.buffers.length,2); owner.submitted(); await owner.dispose();
    assert.equal(f.buffers[0].destroyed,1); assert.equal(f.buffers[1].destroyed,1);
  }
});

test('encoding failure never publishes readiness; discard required, resource stays retained', async () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
  owner.beginFrame({}); f.failEncode(true);
  assert.throws(() => owner.prepare(encoder,view),/encode failure/);
  assert.equal(f.calls.at(-1)[0],'end');
  assert.throws(() => owner.acquire({...view,encoder}));
  assert.throws(() => owner.prepare(encoder,view)); assert.throws(() => owner.submitted());
  owner.discard(); f.failEncode(false); owner.beginFrame({}); owner.prepare(encoder,view);
  assert.equal(f.buffers.length,1); owner.submitted(); await owner.dispose();
});

test('dispose is idempotent, blocks all calls immediately and waits for submitted-work fence', async () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
  let resolve;
  f.queue.onSubmittedWorkDone=() => { f.calls.push(['fence']); return new Promise(r => { resolve=r; }); };
  owner.beginFrame({}); owner.prepare(encoder,view); owner.submitted();
  const done=owner.dispose(); assert.equal(owner.dispose(),done);
  for (const call of [() => owner.beginFrame({}),() => owner.prepare(encoder,view),
    () => owner.acquire({...view,encoder}),() => owner.submitted(),() => owner.discard()]) assert.throws(call);
  await Promise.resolve(); assert.equal(f.buffers[0].destroyed,0);
  assert.equal(f.calls.filter(c => c[0] === 'fence').length,1);
  resolve(); await done; assert.equal(f.buffers[0].destroyed,1);
  assert.equal(owner.dispose(),done);
});

test('failed retirement fence rejects rather than destroying potentially in-flight storage', async () => {
  const f=fixture(), owner=f.owner(), encoder=f.encoder(), view=f.view();
  f.queue.onSubmittedWorkDone=() => Promise.reject(Error('fence failure'));
  owner.beginFrame({}); owner.prepare(encoder,view); owner.submitted();
  const done=owner.dispose(); await assert.rejects(done,/fence failure/);
  assert.equal(f.buffers[0].destroyed,0); assert.equal(owner.dispose(),done);
  assert.throws(() => owner.beginFrame({}));
});
