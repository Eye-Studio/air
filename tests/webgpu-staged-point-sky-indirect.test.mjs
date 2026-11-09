import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPointSkyControllerProgram} from '../tools/point-sky-controller-gpu.mjs';
import {createWebGPUStagedPointSkyIndirect} from '../rhi/webgpu-staged-point-sky-indirect.mjs';
import {packSkyRadianceFieldInput} from '../rhi/webgpu-sky-radiance-input.mjs';

const p=await buildPointSkyControllerProgram();
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const turn=()=>new Promise(r=>setImmediate(r));
const descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,bodyId:'earth',modelRevision:'test',
  bodyCenter:[0,-6371000,0],radius:6371000,anchor:[0,8,0],east:[1,0,0],up:[0,1,0],north:[0,0,1],sunDirection:[0,1,0],
  sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]};

test.before(()=>{Object.assign(globalThis,{GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{UNIFORM:64,STORAGE:128,COPY_SRC:4,COPY_DST:8},
  GPUTextureUsage:{TEXTURE_BINDING:4,STORAGE_BINDING:8,COPY_SRC:1,COPY_DST:2}});});
test.after(()=>{for(const name of ['GPUShaderStage','GPUBufferUsage','GPUTextureUsage'])delete globalThis[name];});

function fixture(options={}){
  const lost=deferred(),fence=deferred(),resources=[],events=[],writes=[],compiles=[];let admitted=true;
  const make=spec=>{const r={spec,width:spec.size?.[0],height:spec.size?.[1],format:spec.format,dead:0,
    destroy(){this.dead++;},createView(){return {texture:this};}};resources.push(r);return r;};
  const device={lost:lost.promise,limits:{maxTextureDimension2D:16384,maxBufferSize:256*1024*1024,minUniformBufferOffsetAlignment:256},
    queue:{writeBuffer(buffer,offset,data){writes.push({buffer,data:data.slice()});},onSubmittedWorkDone:()=>fence.promise},
    createBuffer:make,createTexture:make,createBindGroupLayout:spec=>({spec}),createPipelineLayout:spec=>({spec}),createBindGroup:spec=>({spec})};
  const compile=async request=>{compiles.push(request);await options.compile?.(request);return{getBindGroupLayout:i=>request.layout.spec.bindGroupLayouts[i]};};
  const owner=createWebGPUStagedPointSkyIndirect({device,canonical:p.canonical,selector:p.selector,compile,
    bodyRadius:6371000,sceneLayoutDescriptor:{entries:p.contracts.sceneLayout},indirectLayoutDescriptor:{entries:p.contracts.layouts.indirect},
    maxFrames:options.maxFrames??2,packInput(s,o,d,ready){options.onPolicy?.();if(!admitted)return null;const data=packSkyRadianceFieldInput(s,o,d,ready);
      data[3]=0;data[7]=1;data[11]=1;data[15]=1;data[18]=-16;data[19]=16;return data;}});
  const sceneEntries=p.contracts.sceneLayout.map(e=>({binding:e.binding,resource:e.buffer?{buffer:{binding:e.binding}}:{binding:e.binding}}));
  const geometry={terrain:{buffer:sceneEntries.find(x=>x.binding===16).resource.buffer,epoch:Object.freeze({})},
    relief:{buffer:sceneEntries.find(x=>x.binding===18).resource.buffer,epoch:Object.freeze({})}};
  const uniforms=new Float32Array(124);uniforms.set([32,16,0]);uniforms[41]=1;uniforms[43]=36;uniforms[44]=1;uniforms[46]=1;
  uniforms[47]=1;uniforms[48]=1;uniforms[57]=-6371000;uniforms[59]=10;uniforms[89]=6371000;
  const encoder=(fail='')=>({clearBuffer(){},copyBufferToBuffer(){},copyBufferToTexture(){},beginComputePass({label}){
    events.push(label);if(label===fail)throw Error('partial '+label);return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}});
  const views=Object.fromEntries(['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxScratchView','fxTempView'].map(k=>[k,{k}]));
  const encode=(e,extra={})=>owner.encode({encoder:e,descriptor,uniforms,renderOrigin:[0,0,0],maxDistance:32,sceneEntries,geometry,views,
    width:32,height:16,targetWidth:32,targetHeight:16,...extra});
  return{owner,encode,encoder,resources,events,writes,compiles,fence,lost,uniforms,deny(){admitted=false;}};
}

test('explicit preparation uses staged producer and tiled consumer; actual124F32 frame is owned and padded',async()=>{
  const m=fixture();assert.equal(m.encode(m.encoder()),false);assert.equal(m.resources.length,0);
  await m.owner.prepare();assert.equal(m.compiles.length,12);const e=m.encoder();assert.equal(m.encode(e),true);
  assert.deepEqual(m.events.slice(0,5),['point-sky-firstGather','point-sky-firstRoot','point-sky-volumeGather','point-sky-volumeRoot','point-sky-resolve']);
  assert.equal(m.events[5],'indirect-continuation-tile');
  const domain=m.writes.find(x=>x.buffer.spec.label==='indirect-field-domain-snapshot');assert.equal(domain.data[17],32);
  m.uniforms.fill(0);assert.ok(m.writes.some(x=>x.data.length===128&&x.data[89]===6371000));
  await assert.rejects(m.owner.dispose(),/Submit or discard/);m.owner.discard(e);await m.owner.dispose();assert.ok(m.resources.every(x=>x.dead===1));
});

test('denied policy performs exact staged transport without a sky producer or field allocation',async()=>{
  const m=fixture();await m.owner.prepare();m.deny();const e=m.encoder();assert.equal(m.encode(e,{sky:{forged:true}}),true);
  assert.deepEqual(m.events,['indirect-continuation-tile']);assert.equal(m.owner.status().exactFrames,1);
  assert.equal(m.owner.status().producer.frameSlots,0);assert.ok(!m.writes.some(x=>x.buffer.spec.label==='indirect-field-domain-snapshot'));
  m.owner.discard(e);await m.owner.dispose();
});

test('field and consumer stay pinned until both queue retirements; geometry reuses only after submission',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder();m.encode(e);
  const done=m.owner.afterSubmit(e);assert.equal(m.owner.afterSubmit(e),done,'Repeated submit returns the original fence, not premature success');
  let settled=false;done.then(()=>{settled=true;});await turn();assert.equal(settled,false);
  assert.equal(m.owner.status().consumer.busySlots,1);assert.equal(m.owner.status().producer.liveTickets,1);
  assert.throws(()=>m.owner.discard(e),/Submitted/);m.fence.resolve();await done;
  const next=m.encoder();m.encode(next);assert.equal(m.owner.status().producer.reuses,1);
  m.owner.discard(next);await m.owner.dispose();assert.ok(m.resources.every(x=>x.dead===1));
});

test('policy mutation of caller frame cannot diverge producer/consumer or exact fallback snapshots',async()=>{
  for(const admitted of [true,false]){
    let caller;const m=fixture({onPolicy(){caller[43]=72;}});caller=m.uniforms;
    await m.owner.prepare();if(!admitted)m.deny();const e=m.encoder();assert.equal(m.encode(e),true);
    assert.equal(caller[43],72);
    const uploaded=m.writes.find(x=>x.buffer.spec.label==='indirect-frame-snapshot');assert.equal(uploaded.data[43],36);
    for(const write of m.writes.filter(x=>x.data.length===128))assert.equal(write.data[43],36);
    m.owner.discard(e);await m.owner.dispose();
  }
});

for(const fail of ['point-sky-volumeRoot','indirect-continuation-tile'])test('partial '+fail+' requires whole encoder discard',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder(fail);assert.throws(()=>m.encode(e),/partial/);
  assert.throws(()=>m.encode(e),/Fresh/);assert.throws(()=>m.owner.afterSubmit(e),/Discard/);
  await assert.rejects(m.owner.dispose(),/Submit or discard/);m.owner.discard(e);await m.owner.dispose();assert.ok(m.resources.every(x=>x.dead===1));
});

test('disposal during producer preparation drains children and cannot publish a ready consumer',async()=>{
  const gate=deferred();let entered=false;const m=fixture({compile:async()=>{if(!entered){entered=true;await gate.promise;}}});
  const preparation=m.owner.prepare();await turn();const stopped=m.owner.dispose();gate.resolve();await assert.rejects(preparation,/disposed|closed/);
  await stopped;assert.equal(m.owner.status().ready,false);assert.ok(m.resources.every(x=>x.dead===1));
});
