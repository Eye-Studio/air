import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fixture } from '../qa/character-pose-owner.mjs';
import { createCharacterPosePass, assertCharacterPoseConsumer } from '../rhi/character-pose-pass.mjs';
import { createCharacterGeometryPass, isCharacterGeometryPublication } from '../rhi/character-geometry-pass.mjs';
import { packCharacterGpuGeometryMetadata } from '../engine/character/gpu-geometry-packet.mjs';

const identity=()=>Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
const metadata=n=>packCharacterGpuGeometryMetadata({revision:1,fullCount:n,compactCount:n,
  remaps:Uint32Array.from({length:n},(_,i)=>i),uvs:new Float32Array(n*2)});
function mock() {
  const buffers=[],writes=[],events=[];let lose;
  const device={limits:{},lost:new Promise(resolve=>{lose=resolve;}),
    queue:{writeBuffer(buffer,offset,data){writes.push({buffer,offset,data:new Uint8Array(data.buffer,data.byteOffset,data.byteLength).slice()});},
      onSubmittedWorkDone:async()=>{}},
    pushErrorScope(){},popErrorScope:async()=>null,createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),
    createComputePipelineAsync:async d=>d,createBindGroup:d=>d,
    createBuffer:d=>{const b={...d,destroyed:false,destroy(){this.destroyed=true;}};buffers.push(b);return b;},
  };
  const encoder=()=>({copyBufferToBuffer(...args){events.push({copy:args});},
    beginComputePass(desc){events.push({compute:desc?.label});return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};},
    beginRenderPass(){return {setPipeline(){},setBindGroup(){},setViewport(){},setScissorRect(){},
      setVertexBuffer(_,buffer){events.push({vertex:buffer});},setIndexBuffer(){},
      drawIndexed(){events.push({direct:true});},drawIndexedIndirect(buffer){events.push({indirect:buffer});},end(){}};},
  });
  return {device,buffers,writes,events,encoder,lose};
}
async function owners(m,options={}) {
  const pose=await createCharacterPosePass(m.device,{skinningSource:'skin',supportSource:'support',maxSlots:3});
  const geometry=await createCharacterGeometryPass(m.device,{source:'pack',consumerSource:'gate',...options});
  return {pose,geometry};
}

test('real RHI producer receipt binds same encoder; geometry never uploads CPU pose or submits',async()=>{
  const m=mock(),{pose,geometry}=await owners(m),input=fixture(),meta=metadata(65);
  const first=m.encoder(),prior=pose.encode(first,input);pose.afterSubmit(first);
  const e=m.encoder(),current=pose.encode(e,input);
  const pub=geometry.encode(e,{current,previous:prior,metadata:meta,indexCount:3,motionValid:true});
  assert.deepEqual(m.events.filter(x=>x.compute).slice(-6).map(x=>x.compute),[
    'character-skin','character-support-partial','character-support-finalize',
    'character-geometry-pack','character-geometry-finalize','character-geometry-draw-gate']);
  assert.equal(m.writes.filter(w=>w.buffer===pub.rasterBuffer||w.buffer===pub.refitBuffer).length,0);
  assert.deepEqual([...new Uint32Array(m.writes.find(w=>w.buffer===pub.indirectBuffer).data.buffer)],[0,0,0,0,0]);
  const ub=m.device.createBuffer({size:512,usage:72});
  const binding=geometry.prepareRaster(e,pub,ub,{metadata:meta,vertexCount:65,sourceVertexCount:65,indexCount:3});
  assert.equal(binding.rasterBuffer,pub.rasterBuffer);
  assert.deepEqual(m.events.filter(x=>x.copy).map(x=>x.copy),[
    [current.supportBuffer,current.modelByteOffset,ub,64,64],
    [prior.supportBuffer,prior.modelByteOffset,ub,384,64],
  ]);
  assert.throws(()=>geometry.prepareRaster(m.encoder(),pub,ub,{}),/publication\/encoder/);
  pose.afterSubmit(e);geometry.afterSubmit(e);
  assert.throws(()=>geometry.prepareRaster(e,pub,ub,{}),/publication\/encoder/);
  geometry.release(pub);assert.equal(isCharacterGeometryPublication(pub),false);
  pose.release(current);pose.release(prior);await geometry.dispose();await pose.dispose();
  assert.equal(geometry.resourceState.owned,0);
});

test('foreign/stale/current-vs-prior receipts, topology identity and bounds fail closed',async()=>{
  const m=mock(),{pose,geometry}=await owners(m,{maxSlots:1,maxStaticPackets:1});
  const e=m.encoder(),current=pose.encode(e,fixture()),meta=metadata(65),args={current,metadata:meta,indexCount:3};
  const count=m.buffers.length;
  assert.throws(()=>geometry.encode(m.encoder(),args),/consumer encoder/);
  assert.throws(()=>assertCharacterPoseConsumer(current,{},e),/device mismatch/);
  assert.throws(()=>geometry.encode(e,{...args,previous:current,motionValid:true}),/consumer encoder/);
  assert.throws(()=>geometry.encode(e,{...args,indexCount:4}),/indexCount/);
  assert.equal(m.buffers.length,count);
  const pub=geometry.encode(e,args),ub=m.device.createBuffer({size:512,usage:72});
  assert.throws(()=>geometry.prepareRaster(e,pub,ub,{metadata:metadata(65),vertexCount:65,sourceVertexCount:65,indexCount:3}),/mesh identity/);
  pose.afterSubmit(e);geometry.afterSubmit(e);geometry.release(pub);pose.release(current);
  assert.throws(()=>assertCharacterPoseConsumer(current,m.device,e),/stale/);
  const next=m.encoder(),p2=pose.encode(next,fixture());
  assert.throws(()=>geometry.encode(next,{current:p2,metadata:metadata(65),indexCount:3}),/static residency/);
  await geometry.retireStatic(meta);
  const recovered=geometry.encode(next,{current:p2,metadata:meta,indexCount:3});
  pose.afterSubmit(next);geometry.afterSubmit(next);geometry.release(recovered);pose.release(p2);
  await geometry.dispose();await pose.dispose();
});

test('partial allocation failure closes owner and retains every new buffer for fenced disposal',async()=>{
  const m=mock(),{pose,geometry}=await owners(m);
  const e=m.encoder(),current=pose.encode(e,fixture()),allocate=m.device.createBuffer;
  m.device.createBuffer=d=>{if(d.label==='character-geometry-gate-params')throw Error('injected');return allocate(d);};
  assert.throws(()=>geometry.encode(e,{current,metadata:metadata(65),indexCount:3}),/injected/);
  assert.throws(()=>geometry.encode(e,{}),/closed/);
  pose.abort(e);await geometry.dispose();await pose.dispose();
  assert.ok(m.buffers.every(b=>b.destroyed));
});

test('actual raster adapter uses GPU buffers/indirect draws without reading CPU vertex arrays',async()=>{
  const m=mock(),{pose,geometry}=await owners(m),meta=metadata(65);
  Object.assign(m.device,{createSampler:()=>({}),createTexture:()=>({createView:()=>({})}),
    createRenderPipelineAsync:async d=>d});
  const window={EngineCharacterShaders:{surface:'',shadow:''}};
  vm.runInNewContext(readFileSync(new URL('../rhi/character-pass.js',import.meta.url),'utf8'),{
    window,Float32Array,Uint32Array,GPUShaderStage:{VERTEX:1,FRAGMENT:2},
    GPUBufferUsage:{VERTEX:32,INDEX:16,COPY_DST:8,UNIFORM:64},GPUTextureUsage:{TEXTURE_BINDING:4,RENDER_ATTACHMENT:16},
  });
  const raster=await window.EngineCharacterPass.createWebGPUPass(m.device,'rgba8unorm',{gpuGeometryPass:geometry});
  raster.setTextureViews({color:{},normal:{},metallic:{},roughness:{}});
  await raster.uploadMesh({vertexCount:65,sourceVertexCount:65,indexCount:3,indices:Uint16Array.of(0,1,2),gpuGeometryMetadata:meta});
  const e=m.encoder(),current=pose.encode(e,fixture());
  const pub=geometry.encode(e,{current,metadata:meta,indexCount:3});
  const state={viewProjMatrix:identity(),modelMatrix:identity(),gpuGeometry:pub};
  Object.defineProperty(state,'positions',{get(){throw Error('CPU pose accessed');}});
  raster.beginFrame();
  raster.draw(e,{}, {},state,{x:0,y:0,width:32,height:24},{sunDir:{x:0,y:1,z:0}},
    [{opacity:.4},{opacity:.3}],null,{});
  assert.equal(m.events.filter(x=>x.indirect).length,3);
  assert.equal(m.events.filter(x=>x.direct).length,0);
  assert.ok(m.events.filter(x=>x.vertex).every(x=>x.vertex===pub.rasterBuffer));
  assert.equal(m.events.filter(x=>x.copy).length,6,'models copied for surface and two shadow draws');
  pose.afterSubmit(e);geometry.afterSubmit(e);geometry.release(pub);pose.release(current);
  raster.dispose();await geometry.dispose();await pose.dispose();
});

test('released slots retain peak capacities and upload stable metadata only once',async()=>{
  const m=mock(),{pose,geometry}=await owners(m,{maxSlots:1});
  const inputs=[fixture(),fixture(129)],metas=[metadata(65),metadata(129)];
  let peak;
  for(const i of [0,1,0,1]){
    const e=m.encoder(),current=pose.encode(e,inputs[i]);
    const pub=geometry.encode(e,{current,metadata:metas[i],indexCount:3});
    pose.afterSubmit(e);geometry.afterSubmit(e);geometry.release(pub);pose.release(current);
    const allocations=m.buffers.filter(b=>b.label?.startsWith('character-geometry-')).length;
    if(peak!==undefined)assert.equal(allocations,peak);
    if(i===1)peak=allocations;
  }
  assert.equal(m.writes.filter(w=>w.buffer.label==='character-geometry-static').length,2);
  await geometry.dispose();await pose.dispose();assert.ok(m.buffers.every(b=>b.destroyed));
});

test('partial raster model copy fails closed and actual loss clears an unsubmitted publication',async()=>{
  for(const kind of ['copy','loss']){
    const m=mock(),{pose,geometry}=await owners(m),meta=metadata(65),e=m.encoder();
    const current=pose.encode(e,fixture()),pub=geometry.encode(e,{current,metadata:meta,indexCount:3});
    if(kind==='copy'){
      let copies=0;e.copyBufferToBuffer=()=>{if(++copies===2)throw Error('copy injected');};
      assert.throws(()=>geometry.prepareRaster(e,pub,m.device.createBuffer({size:512,usage:72}),
        {metadata:meta,vertexCount:65,sourceVertexCount:65,indexCount:3}),/copy injected/);
      pose.abort(e);
    }else{m.lose({reason:'destroyed'});await Promise.resolve();await Promise.resolve();}
    assert.equal(isCharacterGeometryPublication(pub),false);
    await geometry.dispose();await pose.dispose();
    assert.equal(geometry.resourceState.owned,0);
  }
});
