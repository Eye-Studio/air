import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainMeshHitPass, readTerrainMeshHitOutput } from '../rhi/terrain-mesh-hit-pass.mjs';
import { createTerrainMeshResidency } from '../rhi/terrain-mesh-residency.mjs';
const defer = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise,resolve,reject }; };
const original = {};
test.before(() => {
  for (const key of ['GPUShaderStage','GPUBufferUsage','GPUTextureUsage']) original[key] = globalThis[key];
  Object.assign(globalThis, { GPUShaderStage:{VERTEX:1,FRAGMENT:2},GPUBufferUsage:{UNIFORM:64,COPY_DST:8},
    GPUTextureUsage:{RENDER_ATTACHMENT:16,TEXTURE_BINDING:4,COPY_SRC:1} });
});
test.after(() => { for (const [key,value] of Object.entries(original)) { if(value===undefined)delete globalThis[key];else globalThis[key]=value; } });
function fixture() {
  const buffers=[],textures=[],draws=[],writes=[],fences=[],pipelines=[];
  const device={limits:{maxUniformBufferBindingSize:65536,maxTextureDimension2D:8192},
    queue:{writeBuffer(buffer,offset,data){writes.push({buffer,offset,data:data.slice()});},onSubmittedWorkDone(){const fence=defer();fences.push(fence);return fence.promise;}},
    createBindGroupLayout: descriptor=>descriptor,createPipelineLayout: descriptor=>descriptor,
    createShaderModule: descriptor=>({...descriptor,getCompilationInfo:async()=>({messages:[]})}),
    async createRenderPipelineAsync(descriptor){pipelines.push(descriptor);return descriptor;},
    createBuffer(descriptor){const buffer={descriptor,destroyed:false,destroy(){this.destroyed=true;}};buffers.push(buffer);return buffer;},
    createTexture(descriptor){const texture={descriptor,destroyed:false,createView(){return{texture:this};},destroy(){this.destroyed=true;}};textures.push(texture);return texture;},
    createBindGroup: descriptor=>descriptor};
  const encoder=()=>({beginRenderPass(descriptor){const draw={descriptor};draws.push(draw);return{
    setPipeline(p){draw.pipeline=p;},setBindGroup(_i,g){draw.group=g;},setViewport(...v){draw.viewport=v;},
    setScissorRect(...v){draw.scissor=v;},draw(...v){draw.args=v;},end(){draw.ended=true;}};}});
  return {device,buffers,textures,draws,writes,fences,pipelines,encoder};
}
const options = (x=0,width=16)=>({cameraUniforms:new Float32Array(4),projectionOptions:{
  camera:{position:[6371000,1.75,4],right:[1,0,0],up:[0,1,0],forward:[0,0,-1]},
  fovDegrees:60,view:{width,height:24,eyeOffsetX:x,framebufferWidth:32,framebufferHeight:24},
  coverageOffset:[0,0],rayYSign:-1,near:.1,far:100,depthMode:'reverse'}});
function source() {
  const owner=createTerrainMeshResidency({maxBytes:192,allocate:()=>({}),destroy:()=>{}});
  const tx=owner.prepare({source:{},revision:0,lod:0,renderOrigin:[6371000,0,0]},
    {positions:new Float32Array([0,0,-2,1,0,-2,0,1,-2]),indices:new Uint32Array([0,1,2]),
      errorMeters:0,sourceErrorMeters:0,quantizationErrorMeters:0,constructionErrorMeters:0,linearErrorScale:1});
  tx.commit();tx.dispose();return owner;
}
const create=f=>createTerrainMeshHitPass({device:f.device,wgsl:'terrainView.cameraOffset.xyz',cameraByteLength:16,maxBytes:65536});

test('two eyes retain distinct uniform slots, clear once and publish only to the matching encoder',async()=>{
  const f=fixture(),pass=await create(f),mesh=source(),encoder=f.encoder();
  const a=pass.encode(encoder,mesh,options()),b=pass.encode(encoder,mesh,options(16));
  assert.equal(a,b);assert.equal(f.draws[0].descriptor.colorAttachments[0].loadOp,'clear');
  assert.equal(f.draws[1].descriptor.colorAttachments[0].loadOp,'load');
  assert.deepEqual(f.draws.map(d=>d.args),[[6,1],[6,1]]);
  assert.notEqual(f.writes[0].buffer,f.writes[2].buffer);
  assert.deepEqual(f.draws[1].scissor,[16,0,16,24]);
  assert.equal(f.pipelines[0].depthStencil.depthCompare,'greater');
  assert.equal(readTerrainMeshHitOutput(a,{device:f.device,encoder}).format,'rgba32float');
  assert.throws(()=>readTerrainMeshHitOutput(a,{device:f.device,encoder:{}}),/stale/);
  assert.throws(()=>readTerrainMeshHitOutput(a,{device:{},encoder}),/stale/);
  assert.throws(()=>pass.dispose(),/unsubmitted/);
  const done=pass.submitted(encoder);assert.equal(mesh.stats().frameLeases,2);
  assert.throws(()=>readTerrainMeshHitOutput(a,{device:f.device,encoder}),/stale/);
  f.fences[0].resolve();await done;await pass.whenIdle();await mesh.whenIdle();
  assert.equal(mesh.stats().frameLeases,0);pass.dispose();mesh.dispose();
  assert.equal(pass.stats().bytes,0);
});

test('pending frame resources are not reused; completed frames reuse targets and uniform buffers',async()=>{
  const f=fixture(),pass=await create(f),mesh=source();
  const a=f.encoder(),b=f.encoder();pass.encode(a,mesh,options());const pa=pass.submitted(a);
  pass.encode(b,mesh,options());const pb=pass.submitted(b);
  assert.equal(f.textures.length,4);assert.equal(f.buffers.length,4);
  f.fences[0].resolve();await pa;const c=f.encoder();pass.encode(c,mesh,options());
  assert.equal(f.textures.length,4);assert.equal(f.buffers.length,4);
  pass.abort(c);assert.throws(()=>pass.encode(c,mesh,options()),/submitted\/discarded/);
  f.fences[1].resolve();await pb;pass.dispose();await pass.whenIdle();mesh.dispose();await mesh.whenIdle();
});

test('encode failure discards earlier views and releases leases without submitting',async()=>{
  const f=fixture(),pass=await create(f),mesh=source(),encoder=f.encoder();
  const publication=pass.encode(encoder,mesh,options());
  const invalid=options();invalid.cameraUniforms=new Float32Array(8);
  assert.throws(()=>pass.encode(encoder,mesh,invalid),/camera layout/);
  await mesh.whenIdle();assert.equal(mesh.stats().frameLeases,0);
  assert.throws(()=>readTerrainMeshHitOutput(publication,{device:f.device,encoder}),/stale/);
  assert.throws(()=>pass.submitted(encoder),/Unknown/);pass.dispose();mesh.dispose();
});

test('overlapping camera viewports cannot retain incompatible previous-view depth or misses',async()=>{
  const f=fixture(),pass=await create(f),mesh=source(),encoder=f.encoder();
  const publication=pass.encode(encoder,mesh,options(0,32));
  assert.throws(()=>pass.encode(encoder,mesh,options(16)),/must not overlap/);
  assert.equal(f.draws.length,1);
  await mesh.whenIdle();assert.equal(mesh.stats().frameLeases,0);
  assert.throws(()=>readTerrainMeshHitOutput(publication,{device:f.device,encoder}),/stale/);
  pass.dispose();mesh.dispose();
});

test('failed queue completion quarantines GPU memory and source leases rather than freeing early',async()=>{
  const f=fixture(),pass=await create(f),mesh=source(),encoder=f.encoder();
  pass.encode(encoder,mesh,options());const done=pass.submitted(encoder);
  f.fences[0].reject(Error('device lost'));await done;
  await assert.rejects(pass.whenIdle(),/completion failed/);
  await assert.rejects(mesh.whenIdle(),/retirement failed/);
  pass.dispose();mesh.dispose();assert.ok(pass.stats().bytes>0);assert.ok(mesh.stats().bytes>0);
  assert.ok(f.textures.every(t=>!t.destroyed));
});

test('frame capacity and memory budgets fail without leaking an acquired mesh lease',async()=>{
  const f=fixture(),pass=await createTerrainMeshHitPass({device:f.device,wgsl:'terrainView.cameraOffset.xyz',cameraByteLength:16,maxFrames:1,maxBytes:20000}),mesh=source();
  const a=f.encoder();pass.encode(a,mesh,options());const done=pass.submitted(a);
  assert.throws(()=>pass.encode(f.encoder(),mesh,options()),/frame capacity/);
  f.fences[0].resolve();await done;
  const large=options(0,32);large.projectionOptions.view.framebufferWidth=4096;large.projectionOptions.view.framebufferHeight=4096;
  assert.throws(()=>pass.encode(f.encoder(),mesh,large),/byte budget/);
  await mesh.whenIdle();assert.equal(mesh.stats().frameLeases,0);pass.dispose();mesh.dispose();
});
