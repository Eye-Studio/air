import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOrbitalQueueFixture as build,referenceOrbitalQueue as reference,verifyOrbitalQueueReadback as verify} from '../tools/orbital-glass-worklist-fixture.mjs';
import {orbitalGlassPaneCases} from '../tools/orbital-glass-pane-fixture.mjs';
import {ORBITAL_GLASS_QUEUE_ABI as abi} from '../shaders/webgpu/orbital-glass-worklist.mjs';

test('queue reference retains energy and residual across budget, capacity, drain, opaque and unknown cases',()=>{
  for(const c of orbitalGlassPaneCases()){
    const seed=reference(c,0),step=reference(c,1),full=reference(c,2),drained=reference(c,3),opaque=reference(c,4),
      unknown=reference(c,5),resumed=reference(c,7),stalled=reference(c,8);
    assert.deepEqual(full.pending,seed.pending);assert.equal(full.events,0);assert.equal(full.count,4);
    assert.equal(drained.count,0);assert.equal(drained.drain1,2);assert.equal(drained.drain2,0);
    assert.deepEqual(drained.pending,seed.pending);
    assert.equal(opaque.last.kind,1);assert.equal(opaque.last.tag,77);assert.equal(opaque.state,0);
    assert.equal(unknown.state,2);assert.deepEqual(unknown.pending,seed.pending);
    assert.equal(resumed.count,1);assert.equal(resumed.events,1);assert.deepEqual(resumed.pending,step.pending);
    assert.equal(stalled.state,2);assert.deepEqual(stalled.pending,step.pending);
    for(const r of [seed,step,full,drained,opaque,unknown,resumed,stalled]){
      assert.ok(r.pending.every(v=>v>=0));
      for(let i=0;i<3;i++)assert.ok(Math.abs(r.pending[i]+r.absorbed[i]+r.delivered[i]+r.queued[i]
        -Math.fround([.2,.4,.8][i]))<1e-14,'independent per-channel conservation');
    }
  }
});

test('queue storage ABI is bounded and actual fixture uses separate producer/consumer passes',()=>{
  assert.deepEqual([abi.stride,abi.headerBytes,abi.packetStride,abi.packetCapacity,abi.batchStride],[352,96,64,4,272]);
  const f=build();assert.equal(f.names.length,374);assert.equal(f.inputs.length,374*88);
  assert.match(f.shader,/fn seed\(@builtin\(global_invocation_id\) id:vec3u\)/);
  assert.match(f.shader,/var q=records\[id.x\].queue;/);
  assert.match(f.shader,/let stored=records\[id.x\].queue;/);
  assert.match(f.shader,/arrayLength\(&records\)==arrayLength\(&cases\)\*816u\/640u/);
  assert.notDeepEqual(build({geometrySet:1}).names,f.names);
});

test('batch delivery negative keeps receipts but destroys the downstream payload',()=>{
  const p=build(),n=build({deliveryNegative:true});
  assert.deepEqual(n.inputs,p.inputs);assert.deepEqual(n.expected,p.expected);
  assert.equal(n.shader.replace('  for(var i=0u;i<batch.count;i++){batch.packets[i].flux=vec3f(0.0);}\n',''),p.shader);
  assert.match(p.shader,/records\[id.x\].batch=first/);
  assert.match(p.shader,/value=vec4f\(a.flux\*\.01,a.parameter\)/);
  assert.match(p.shader,/samePending\(pendingAfter,q\)/);
});

test('capacity negative drops the residual without changing oracle, input or bounds safety',()=>{
  const p=build(),n=build({negative:true});
  assert.deepEqual(n.inputs,p.inputs);assert.deepEqual(n.expected,p.expected);
  assert.equal(n.shader.replace('  if ((*queue).count>=4u) {(*queue).pendingFlux=vec3f(0.0); return false;}\n',''),p.shader);
});

test('raw queue verifier rejects lost residual, duplicate ownership, energy drift and wrong storage ABI',()=>{
  const f=build(),r={names:f.names,actual:f.expected.flatMap(row=>[row,row.slice()])};
  assert.equal(verify(r).maxFluxError,0);
  for(const [row,component,delta]of [[3,0,.000002],[1,3,1],[3,3,3e-7],[5,3,-1]]){
    const changed=structuredClone(r);changed.actual[row][component]+=delta;
    assert.throws(()=>verify(changed),/queue/);
  }
});
