import test from 'node:test';
import assert from 'node:assert/strict';
import {createRigidSurfacePass,packRigidVertices} from '../rhi/rigid-surface-pass.mjs';
const mesh={positions:[0,0,0,1,0,0,0,1,0],normals:[0,0,1,0,0,1,0,0,1],uvs:[0,0,1,0,0,1],indices:[0,1,2]};
function deviceFixture({compileError=false,failGroup=false}={}){
  const buffers=[],writes=[],draws=[];
  return {buffers,writes,draws,
    device:{createShaderModule:()=>({getCompilationInfo:async()=>({messages:compileError?[{type:'error',message:'bad',lineNum:1,linePos:1}]:[]})}),
      createRenderPipelineAsync:async()=>({getBindGroupLayout:()=>({})}),
      createBuffer:()=>{const buffer={destroyed:0,destroy(){this.destroyed++;}};buffers.push(buffer);return buffer;},
      createBindGroup:()=>{if(failGroup)throw Error('group');return{};},
      queue:{writeBuffer:(buffer,offset,data)=>writes.push({buffer,offset,data:data.slice()})}},
    encoder:()=>({beginRenderPass:()=>({setPipeline(){},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed:n=>draws.push(n),end(){}})})};
}
test('packing retains complete f32 attributes/u32 indices without aliased source',()=>{
  const packed=packRigidVertices(mesh);assert.equal(packed.vertices.length,24);
  assert.deepEqual([...packed.vertices.slice(8,16)],[1,0,0,0,0,1,1,0]);
  packed.indices[0]=2;assert.equal(mesh.indices[0],0);
  assert.throws(()=>packRigidVertices({...mesh,indices:[0,1,999]}));
  assert.throws(()=>packRigidVertices({...mesh,uvs:[]}));
  assert.throws(()=>packRigidVertices({...mesh,positions:[Infinity,...mesh.positions.slice(1)]}));
  assert.throws(()=>packRigidVertices({...mesh,positions:[1e100,...mesh.positions.slice(1)]}));
  assert.throws(()=>packRigidVertices({...mesh,normals:new Array(9).fill(0)}),/normal/);
  assert.throws(()=>packRigidVertices({...mesh,materials:['a','b']}),/material/);
});
test('pipeline errors reject and partial upload rolls back owned allocations',async()=>{
  const prior=globalThis.GPUBufferUsage;globalThis.GPUBufferUsage={COPY_DST:1,VERTEX:2,INDEX:4,UNIFORM:8};
  try {
    await assert.rejects(createRigidSurfacePass(deviceFixture({compileError:true}).device),/bad/);
    const fixture=deviceFixture({failGroup:true}),pass=await createRigidSurfacePass(fixture.device);
    assert.throws(()=>pass.upload(mesh,{},{}),/group/);
    assert.equal(fixture.buffers.length,3);assert.ok(fixture.buffers.every(b=>b.destroyed===1));pass.dispose();
  }finally{if(prior===undefined)delete globalThis.GPUBufferUsage;else globalThis.GPUBufferUsage=prior;}
});
test('private ownership, per-view uniform write guard and fenced-caller disposal',async()=>{
  const prior=globalThis.GPUBufferUsage;globalThis.GPUBufferUsage={COPY_DST:1,VERTEX:2,INDEX:4,UNIFORM:8};
  try{
    const fixture=deviceFixture(),pass=await createRigidSurfacePass(fixture.device);
    const handle=pass.upload(mesh,{},{}),encoder=fixture.encoder(),frame=new Float32Array(64);
    const args={colorView:{},depthView:{},frame};assert.ok(Object.isFrozen(handle));
    pass.encode(encoder,handle,args);assert.deepEqual(fixture.draws,[3]);
    assert.throws(()=>pass.encode(encoder,handle,args),/per-view/);
    assert.throws(()=>pass.encode(fixture.encoder(),{},args),/Foreign/);
    assert.throws(()=>pass.encode(fixture.encoder(),handle,{...args,frame:new Float32Array(2)}));
    pass.encode(fixture.encoder(),handle,args);pass.release(handle);
    assert.ok(fixture.buffers.every(b=>b.destroyed===1));
    assert.throws(()=>pass.encode(fixture.encoder(),handle,args),/released/);
    pass.dispose();pass.dispose();assert.throws(()=>pass.upload(mesh,{},{}),/disposed/);
  }finally{if(prior===undefined)delete globalThis.GPUBufferUsage;else globalThis.GPUBufferUsage=prior;}
});
