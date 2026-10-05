import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidMixedBoundaryGpu } from '../rhi/liquid-mixed-boundary-gpu.mjs';

function mock() {
  const buffers=[], copies=[], passes=[];
  const device={pushErrorScope(){},popErrorScope:async()=>null,
    createBindGroupLayout:x=>x,createPipelineLayout:x=>x,createShaderModule:x=>x,
    createComputePipelineAsync:async x=>x,createBindGroup:x=>x,
    createBuffer(d){const b={...d,destroyed:false,getMappedRange:()=>new ArrayBuffer(d.size),unmap(){},
      destroy(){this.destroyed=true;}};buffers.push(b);return b;}};
  const encoder={copyBufferToBuffer(...args){copies.push(args);},beginComputePass(){
    return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){passes.push(1);}};}};
  const input=size=>({size,usage:132,destroyed:false});
  return {device,encoder,buffers,copies,passes,inputs:{bodyPositions:input(32),bodyVolumes:input(8),
    floorPositions:input(64),floorVolumes:input(16),floorStatus:input(16),countF:3}};
}
test('mixed staging preserves prefix offsets, distinct snapshots and caller ownership',async()=>{
  const m=mock(),owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4});
  const a=owner.encode(m.encoder,m.inputs), b=owner.encode(m.encoder,m.inputs);
  assert.equal(a.count,6);assert.equal(a.bodyCount,2);assert.equal(a.countSnapshot.staticB,2);
  assert.notEqual(a.countSnapshot.buffer,b.countSnapshot.buffer);
  assert.deepEqual(m.copies.slice(0,4).map(c=>[c[1],c[3],c[4]]),[[0,0,32],[0,0,8],[0,32,64],[0,8,16]]);
  assert.equal(m.passes.length,2);
  owner.destroy();owner.destroy();
  assert.ok(owner.positions.destroyed&&owner.volumes.destroyed);
  assert.ok(a.resources.every(r=>!r.destroyed),'caller retires snapshots after fence');
  assert.ok(Object.values(m.inputs).filter(v=>typeof v==='object').every(v=>!v.destroyed));
  for(const r of [...a.resources,...b.resources])r.destroy();
  assert.throws(()=>owner.encode(m.encoder,m.inputs),/destroyed/);
});
test('mixed input rejection precedes allocation and commands',async()=>{
  const m=mock(),owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4});
  for(const bad of [{countF:65536},{bodyPositions:{size:32,usage:128}},
    {floorStatus:m.inputs.floorVolumes},{bodyVolumes:owner.volumes},{floorPositions:{size:48,usage:132}}]){
    const before=[m.buffers.length,m.copies.length,m.passes.length];
    assert.throws(()=>owner.encode(m.encoder,{...m.inputs,...bad}));
    assert.deepEqual([m.buffers.length,m.copies.length,m.passes.length],before);
  }
  owner.destroy();
});
test('mixed encode failure retires temporary snapshots but not borrowed outputs',async()=>{
  const m=mock(),owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4});
  const before=m.buffers.length;
  assert.throws(()=>owner.encode({...m.encoder,copyBufferToBuffer(){throw Error('encoder fault');}},m.inputs),/encoder fault/);
  assert.ok(m.buffers.slice(before).every(b=>b.destroyed));
  assert.equal(owner.positions.destroyed,false);owner.destroy();
});
test('mixed owner freezes usage contract across both owners',async()=>{
  const m=mock(),usage={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};
  const owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4,bufferUsage:usage});
  usage.STORAGE=256;usage.COPY_SRC=512;
  const result=owner.encode(m.encoder,m.inputs);owner.destroy();
  result.resources.forEach(r=>r.destroy());
});
test('mixed persistent destruction retries only resources not successfully destroyed',async()=>{
  const m=mock(),owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4});
  let attempts=0;owner.positions.destroy=function(){if(++attempts===1)throw Error('destroy once');this.destroyed=true;};
  assert.throws(()=>owner.destroy(),AggregateError);assert.equal(owner.volumes.destroyed,true);
  owner.destroy();assert.equal(attempts,2);assert.equal(owner.positions.destroyed,true);
  owner.destroy();assert.equal(attempts,2);
});
test('mixed geometry copy faults and cleanup exceptions preserve primary error and continue cleanup',async()=>{
  for(let failure=1;failure<=4;failure++){
    const m=mock(),owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4});
    const before=m.buffers.length;let copies=0;
    assert.throws(()=>owner.encode({...m.encoder,copyBufferToBuffer(){if(++copies===failure)throw Error('copy fault');}},m.inputs),/copy fault/);
    assert.ok(m.buffers.slice(before).every(b=>b.destroyed));assert.equal(owner.positions.destroyed,false);
    owner.positions.destroy=()=>{throw Error('destroy fault');};
    assert.throws(()=>owner.destroy(),AggregateError);assert.equal(owner.volumes.destroyed,true);
  }
});
test('mixed partial creation and count encoding faults retire every new allocation',async()=>{
  const creation=mock(),allocate=creation.device.createBuffer;let calls=0;
  creation.device.createBuffer=d=>{if(++calls===2)throw Error('persistent allocation fault');return allocate(d);};
  await assert.rejects(createLiquidMixedBoundaryGpu(creation.device,'// shader',{bodyCount:2,floorCapacity:4}),/persistent allocation fault/);
  assert.ok(creation.buffers.every(b=>b.destroyed));
  for(const phase of ['uniform','snapshot','bind','pass']){
    const m=mock(),owner=await createLiquidMixedBoundaryGpu(m.device,'// shader',{bodyCount:2,floorCapacity:4});
    const before=m.buffers.length,original=m.device.createBuffer;let newCalls=0;
    if(phase==='uniform'||phase==='snapshot')m.device.createBuffer=d=>{
      if(++newCalls===(phase==='uniform'?1:2))throw Error('count allocation fault');return original(d);};
    if(phase==='bind')m.device.createBindGroup=()=>{throw Error('count bind fault');};
    const encoder=phase==='pass'?{...m.encoder,beginComputePass(){throw Error('count pass fault');}}:m.encoder;
    assert.throws(()=>owner.encode(encoder,m.inputs),/count .* fault/);
    assert.ok(m.buffers.slice(before).every(b=>b.destroyed));assert.equal(owner.positions.destroyed,false);
    owner.destroy();
  }
});
