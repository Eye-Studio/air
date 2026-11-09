import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaticMeshQueryPass} from '../rhi/static-mesh-query-pass.mjs';
import {createStaticMeshQueryPacket} from '../engine/render/static-mesh-query-packet.mjs';
import {createStaticMeshQueryWGSL} from '../shaders/webgpu/static-mesh-query.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {getTriangleIntersectionWGSL} from '../shaders/webgpu/shared-triangle.mjs';
const h=await loadRayTransport('glass'),triangleSource=getTriangleIntersectionWGSL(h.ray.createRayCharacterWGSL());
const mesh={positions:new Float32Array([-1,-1,3,1,-1,3,0,1,3]),normals:new Float32Array([0,0,-1,0,0,-1,0,0,-1]),uvs:new Float32Array([0,0,1,0,.5,1]),indices:new Uint32Array([0,1,2]),materialIndex:2};
const packet=()=>createStaticMeshQueryPacket([mesh]);
function fixture(){
 const writes=[],buffers=[],sources=[],passes=[];let fence=Promise.resolve();
 const device={limits:{maxStorageBufferBindingSize:134217728},queue:{writeBuffer:(buffer,offset,data)=>writes.push({buffer,data:data.slice()}),onSubmittedWorkDone:()=>fence},
  createShaderModule:d=>(sources.push(d),{getCompilationInfo:async()=>({messages:[]})}),createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
  createComputePipelineAsync:async d=>d,createBindGroup:d=>d,createBuffer:d=>{const b={...d,dead:0,destroy(){this.dead++;}};buffers.push(b);return b;}};
 const encoder=()=>({beginComputePass(d){passes.push(d);return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}});
 return {device,writes,buffers,sources,passes,encoder,setFence:v=>{fence=v;}};
}
Object.assign(globalThis,{GPUBufferUsage:{STORAGE:128,COPY_DST:8,UNIFORM:64}});

test('query reuses exact canonical triangle predicate without changing the character shader',()=>{
 const source=h.ray.createRayCharacterWGSL();assert.ok(source.includes(triangleSource));
 assert.equal(triangleSource,(h.window.EngineDirectTransportBuilder.functionRange(source,'intersectTriangle')).text);
 const code=createStaticMeshQueryWGSL(triangleSource);assert.doesNotMatch(code,/atmosphere|shadeInternal|textureSample/);
 assert.match(code,/out.uvStatus.w=3.0/);assert.match(code,/out.uvStatus.w=2.0/);
 assert.throws(()=>createStaticMeshQueryWGSL('no shader'),/predicate/);
});

test('immutable geometry upload and separate pre-submit uniform slots preserve query controls',async()=>{
 const f=fixture(),input=packet(),copy=input.data.slice(),owner=await createStaticMeshQueryPass(f.device,{packet:input,triangleSource,maxRays:64,maxNodeVisits:16});
 assert.equal(f.sources[0].code,createStaticMeshQueryWGSL(triangleSource));input.data.fill(999);assert.deepEqual(f.writes[0].data,copy);
 const encoder=f.encoder(),rays={size:64*32},results={size:64*64};assert.throws(()=>owner.encode(encoder,{rays,results,count:64}),/Begin/);
 owner.beginFrame();owner.encode(encoder,{rays,results,count:64});owner.encode(encoder,{rays,results,count:2,anyHit:true});
 const uniforms=f.writes.filter(w=>w.data instanceof Uint32Array);assert.equal(uniforms.length,2);assert.notEqual(uniforms[0].buffer,uniforms[1].buffer);
 assert.deepEqual(Array.from(uniforms[0].data),[1,8,1,64,1,0,0,0]);assert.equal(uniforms[1].data[5],1);
 assert.throws(()=>owner.beginFrame(),/Submit or discard/);await assert.rejects(owner.dispose(),/Discard/);
 assert.throws(()=>owner.afterSubmit(f.encoder()),/mismatch/);owner.afterSubmit(encoder);await owner.dispose();assert.ok(f.buffers.every(b=>b.dead===1));
});

test('bad geometry, aliases, capacity and total traversal work reject before encoding',async()=>{
 const f=fixture();await assert.rejects(createStaticMeshQueryPass(f.device,{packet:packet(),triangleSource,maxRays:65536,maxNodeVisits:4096}),/budget/);
 const corrupt=packet();corrupt.data[3]=0;await assert.rejects(createStaticMeshQueryPass(f.device,{packet:corrupt,triangleSource}));assert.equal(f.writes.length,0);
 const owner=await createStaticMeshQueryPass(f.device,{packet:packet(),triangleSource,maxRays:4,maxNodeVisits:4});owner.beginFrame();const encoder=f.encoder(),input={size:128},output={size:256},n=f.writes.length;
 for(const args of [{rays:input,results:input,count:4},{rays:input,results:output,count:5},{rays:input,results:output,count:1,nodeBudget:5},{rays:input,results:output,count:1,anyHit:1}])assert.throws(()=>owner.encode(encoder,args));
 assert.equal(f.writes.length,n);await owner.dispose();
});

test('discard keeps owned geometry alive until an actual queue fence, failed fence never releases it',async()=>{
 const f=fixture(),owner=await createStaticMeshQueryPass(f.device,{packet:packet(),triangleSource});owner.beginFrame();const encoder=f.encoder();owner.encode(encoder,{rays:{size:32},results:{size:64},count:1});owner.discard(encoder);
 f.setFence(Promise.reject(Error('fence failed')));await assert.rejects(owner.dispose(),/fence failed/);assert.ok(f.buffers.every(b=>b.dead===0));
 f.setFence(Promise.resolve());await owner.dispose();assert.ok(f.buffers.every(b=>b.dead===1));
});

test('explicit batch capacity supports tiled query graphs without aliasing earlier uniforms',async()=>{
 const f=fixture(),owner=await createStaticMeshQueryPass(f.device,{packet:packet(),triangleSource,maxBatches:2});owner.beginFrame();const encoder=f.encoder(),args={rays:{size:32},results:{size:64},count:1};
 owner.encode(encoder,args);owner.encode(encoder,{...args,anyHit:true});const n=f.writes.length;
 assert.throws(()=>owner.encode(encoder,args),/batch budget/);assert.equal(f.writes.length,n);
 owner.discard(encoder);await owner.dispose();await assert.rejects(createStaticMeshQueryPass(f.device,{packet:packet(),triangleSource,maxBatches:4097}),/budget/);
});
