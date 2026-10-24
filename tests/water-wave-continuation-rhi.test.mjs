import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaterWaveContinuation} from '../rhi/water-wave-continuation.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
async function setup({proof,failEncode=false,workDiagnostics=false,failCopy=false}={}){
  const buffers=[],events=[],writes=[];
  const device={limits:{},pushErrorScope(){},popErrorScope:async()=>null,createShaderModule:d=>d,
    createComputePipelineAsync:async d=>({d,getBindGroupLayout:i=>({entry:d.compute.entryPoint,index:i})}),createBindGroup:d=>d,
    createBuffer(d){const b={...d,destroyed:false,destroy(){b.destroyed=true;}};buffers.push(b);return b;},
    queue:{writeBuffer(b,o,d){writes.push([b.label,new Uint8Array(d.buffer??d,d.byteOffset??0,d.byteLength).slice()]);},onSubmittedWorkDone:async()=>{events.push('fence');}}};
  const encoder={copyBufferToBuffer(source,so,dest,offset,size){if(failCopy)throw Error('copy failed');events.push(['copy',source.label,dest.label,size]);},
    beginComputePass(d){events.push(d.label);return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
  const endpointToken={},endpoint={encodeGpu(e,{requestOwner,requestToken}){
    events.push('endpoint');if(failEncode)throw Error('encode failed');
    const request=requestOwner.getBinding(e,requestToken);assert.equal(request.count,4);assert.equal(request.size,192);return endpointToken;},
    getBinding:()=>({owner:9,serial:3,count:4,buffer:{size:704},size:704}),
    submitted:async(t,{validation,done})=>{await Promise.all([validation,done,proof??Promise.resolve()]);},
    abandon(){events.push('abandon');},async dispose(){events.push('dispose-endpoint');}};
  const owner=await createWaterWaveContinuation(device,{capacity:2,endpointStages:{},foldedSurface:true,workDiagnostics,sceneLayout:{},createEndpointOwner:async()=>endpoint});
  const geometry={foldedSurface:true,vertices:{},basePositions:{},indices:{},visibilityNodes:{},visibilityInfo:{}};
  const bind=size=>({buffer:{size},size});
  const admission={...bind(192),count:2,queueOwner:4,queueSerial:7,waveHits:bind(192),support:bind(48),expected:bind(16),mesh:bind(16)};
  const input={producer:{getBinding:()=>geometry},geometryToken:{serial:1},admission,frameBuffer:{size:240},optical:[.1,.2,.3,1.333],sceneBindGroup:{}};
  return {owner,input,geometry,encoder,events,buffers,writes};
}

test('wave continuation uses same encoder, exactly two bounded children, and held radiance output',async()=>{
  const s=await setup(),token=s.owner.encode(s.encoder,s.input);
  assert.deepEqual(s.events,['water wave dielectric children','endpoint','water wave child interval clearance','water wave material resolution']);
  const binding=s.owner.getBinding(s.encoder,token);assert.equal(binding.size,64);assert.equal(binding.children.size,512);
  assert.throws(()=>s.owner.getBinding({},token),/matching encoder/);
  await s.owner.retire(token,{validation:Promise.resolve(null),done:Promise.resolve()});await s.owner.dispose();
  assert.ok(s.buffers.every(b=>b.destroyed));
});

test('both validation and endpoint completion hold every child buffer',async()=>{
  const gate=deferred(),s=await setup({proof:gate.promise}),token=s.owner.encode(s.encoder,s.input);
  const retired=s.owner.retire(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  const close=s.owner.dispose();await new Promise(r=>setImmediate(r));assert.ok(s.buffers.every(b=>!b.destroyed));
  gate.resolve();await retired;await close;assert.ok(s.buffers.every(b=>b.destroyed));
});

test('optional child work uses a pre-query COPY and never aliases material children',async()=>{
  const s=await setup({workDiagnostics:true}),token=s.owner.encode(s.encoder,s.input),binding=s.owner.getBinding(s.encoder,token);
  assert.deepEqual(s.events,['water wave dielectric children','endpoint',
    ['copy','water wave optical children','water child work diagnostic COPY',512],
    'water wave child interval clearance','water wave child work diagnostic COPY','water wave material resolution']);
  assert.notEqual(binding.children.buffer,binding.children.work.buffer);assert.equal(binding.children.work.size,512);
  await s.owner.retire(token,{validation:Promise.resolve(null),done:Promise.resolve()});await s.owner.dispose();
  assert.ok(s.buffers.every(b=>b.destroyed));
});
test('failed diagnostic copy quarantines the encoder and discards its endpoint lease before disposal',async()=>{
  const s=await setup({workDiagnostics:true,failCopy:true});
  assert.throws(()=>s.owner.encode(s.encoder,s.input),/copy failed/);
  assert.throws(()=>s.owner.encode(s.encoder,s.input),/closed/);
  s.owner.discardUnsubmitted(s.encoder);await s.owner.dispose();
  assert.ok(s.events.includes('abandon'));assert.ok(!s.events.includes('water wave child interval clearance'));
  assert.ok(s.buffers.every(b=>b.destroyed));
});

test('unsubmitted and partially failed encoders require exact discard before cleanup',async()=>{
  for(const failEncode of [false,true]){
    const s=await setup({failEncode});
    if(failEncode)assert.throws(()=>s.owner.encode(s.encoder,s.input),/encode failed/);else s.owner.encode(s.encoder,s.input);
    assert.throws(()=>s.owner.discardUnsubmitted({}),/original unsubmitted encoder/);
    s.owner.discardUnsubmitted(s.encoder);await s.owner.dispose();assert.ok(s.buffers.every(b=>b.destroyed));
  }
});

test('foreign geometry and invalid optical parameters reject before reserving a frame',async()=>{
  const s=await setup();
  assert.throws(()=>s.owner.encode(s.encoder,{...s.input,optical:[0,0,0,1]}),/inputs/);
  s.owner.discardUnsubmitted(s.encoder);
  s.geometry.foldedSurface=false;assert.throws(()=>s.owner.encode(s.encoder,s.input),/geometry/);
  assert.equal(s.writes.length,0);await s.owner.dispose();
});

test('failed producer proof closes reuse and disposal retains endpoint cleanup ordering',async()=>{
  const s=await setup(),t=s.owner.encode(s.encoder,s.input);
  await assert.rejects(s.owner.retire(t,{validation:Promise.reject(Error('validation failed')),done:Promise.resolve()}),/validation failed/);
  assert.throws(()=>s.owner.encode(s.encoder,s.input),/closed/);await s.owner.dispose();
  assert.ok(s.events.indexOf('dispose-endpoint')<s.events.indexOf('fence'));
});
