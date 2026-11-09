import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPointSkyControllerProgram} from '../tools/point-sky-controller-gpu.mjs';
import {createWebGPUIndirectContinuation} from '../rhi/webgpu-indirect-continuation.mjs';

const program=await buildPointSkyControllerProgram();
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const turn=()=>new Promise(r=>setImmediate(r));
test.before(()=>{
  globalThis.GPUBufferUsage={UNIFORM:64,STORAGE:128,COPY_SRC:4,COPY_DST:8};
  globalThis.GPUTextureUsage={TEXTURE_BINDING:4};
});
test.after(()=>{delete globalThis.GPUBufferUsage;delete globalThis.GPUTextureUsage;});

function fixture(options={}) {
  const fence=deferred(),lost=deferred(),owned=[],compiles=[],writes=[],events=[];
  const make=spec=>{
    if(options.failResource?.(spec))throw Error('allocation failed');
    const r={spec,destroyed:0,destroy(){this.destroyed++;},createView(){return {texture:this};}};
    owned.push(r);return r;
  };
  const device={lost:lost.promise,limits:{minUniformBufferOffsetAlignment:256,maxTextureDimension2D:16384,maxBufferSize:256*1024*1024},
    queue:{writeBuffer(buffer,offset,data){writes.push({buffer,offset,data:data.slice()});},
      onSubmittedWorkDone:options.fence??(()=>fence.promise)},createBuffer:make,createTexture:make,
    createBindGroupLayout:spec=>({spec}),createPipelineLayout:spec=>({spec}),
    createBindGroup(spec){if(options.failGroup?.(spec))throw Error('group failed');return {spec};}};
  const owner=createWebGPUIndirectContinuation({device,...program,selector:program.selector,
    sceneLayoutDescriptor:{entries:program.contracts.sceneLayout},indirectLayoutDescriptor:{entries:program.contracts.layouts.indirect},
    bodyRadius:6371000,maxFrames:options.maxFrames??3,maxTiles:options.maxTiles??4096,pixelStride:options.pixelStride??1,
    async compile(request){compiles.push(request);await options.compile?.(request);return {getBindGroupLayout:i=>request.layout.spec.bindGroupLayouts[i]};}});
  const sceneEntries=program.contracts.sceneLayout.map(e=>({binding:e.binding,resource:e.buffer?{buffer:{binding:e.binding}}:{binding:e.binding}}));
  const geometry={terrain:{buffer:sceneEntries.find(e=>e.binding===16).resource.buffer,epoch:Object.freeze({})},
    relief:{buffer:sceneEntries.find(e=>e.binding===18).resource.buffer,epoch:Object.freeze({})}};
  const views=Object.fromEntries(['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxScratchView','fxTempView'].map(k=>[k,{k}]));
  const frame=(width=65,height=3,eye=5)=>{const f=new Float32Array(124);f.set([width,height,eye]);f[123]=123;return f;};
  const encoder=(fail=()=>false)=>({clearBuffer(buffer,offset,size){events.push({type:'clear',buffer,offset,size});},
    copyBufferToBuffer(a,offset,b,targetOffset,size){events.push({type:'copy',a,b,size});},
    beginComputePass(){events.push({type:'begin'});return {
      setPipeline(p){if(fail('pipeline',p))throw Error('encode failed');events.push({type:'pipeline',p});},
      setBindGroup(g,group,dynamic){assert.equal(dynamic.length,group.spec.layout.spec.entries.filter(e=>e.buffer?.hasDynamicOffset).length);
        events.push({type:'group',g,group,dynamic:[...dynamic]});},
      dispatchWorkgroups(x){events.push({type:'dispatch',x});},end(){events.push({type:'end'});}};}});
  const encode=(e,extra={})=>owner.encode({encoder:e,uniforms:frame(),renderOrigin:[6371000,.125,0],sceneEntries,geometry,views,
    width:65,height:3,targetWidth:70,targetHeight:3,...extra});
  return {owner,device,sceneEntries,geometry,views,frame,encoder,encode,owned,compiles,writes,events,fence,lost};
}

test('lazy preparation compiles eight unique kernels and exposes actual dynamic layout contracts',async()=>{
  const m=fixture();m.owner.discard(null);m.owner.discard(undefined);
  assert.equal(m.encode(m.encoder()),false);assert.equal(m.owned.length,0);assert.equal(m.compiles.length,0);
  await Promise.all([m.owner.prepare(),m.owner.prepare()]);assert.equal(m.compiles.length,8);
  assert.equal(m.compiles.filter(r=>r.entryPoint==='bodyQueryMain').length,1);
  for(const r of m.compiles){assert.ok(r.code.includes('fn '+r.entryPoint));assert.ok(r.layout);}
  await m.owner.dispose();assert.ok(m.owned.every(r=>r.destroyed===1));
});

test('sparse grid reduces execution tiles without changing the full camera or eye snapshot',async()=>{
  const m=fixture({pixelStride:2});await m.owner.prepare();
  const e=m.encoder();assert.equal(m.encode(e),true);
  const frame=m.writes.find(w=>w.data instanceof Float32Array&&w.data.length===128&&w.data[0]===65);
  assert.ok(frame);assert.deepEqual([...frame.data.slice(0,3)],[65,3,5]);
  const packet=m.writes.find(w=>w.buffer.spec.label==='indirect-tile'&&w.data instanceof Uint8Array);
  assert.ok(packet);const d=new DataView(packet.data.buffer,packet.data.byteOffset,packet.data.byteLength);
  assert.equal(d.getUint32(8,true),33);assert.equal(d.getUint32(12,true),2);
  for(const request of m.compiles){
    if(['indirectSkyClassifyMain','indirectSkyResolveMain'].includes(request.entryPoint))assert.match(request.code,/\) \* 2u,0u\)/);
  }
  assert.ok(m.events.some(e=>e.type==='dispatch'&&e.x===2));
  m.owner.discard(e);await m.owner.dispose();
});
test('odd view tiles use distinct aligned snapshots, bounded dispatches and classify-owned reset',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder();assert.equal(m.encode(e),true);
  assert.equal(m.events.filter(e=>e.type==='begin').length,2);
  assert.equal(m.events.filter(e=>e.type==='dispatch').length,20);
  assert.ok(m.events.filter(e=>e.type==='group').some(e=>e.dynamic.includes(256)));
  assert.ok(m.events.filter(e=>e.type==='clear').every(e=>e.buffer.spec.label.endsWith('Ready')));
  const classify=m.compiles.find(r=>r.entryPoint==='indirectSkyClassifyMain').code;
  assert.ok(classify.indexOf('indirectSkyState.pixels[index].metadata = vec4u(0u)')<classify.indexOf('let hit = loadPrimaryHit(pixel)'));
  const packed=m.writes.find(w=>w.buffer.spec.label==='indirect-tile').data;
  const first=new DataView(packed.buffer);assert.equal(first.getUint32(16,true),1);assert.equal(first.getUint32(272,true),2);
  assert.equal(first.getUint32(256,true),64);assert.equal(first.getUint32(264,true),1);
  const upload=m.writes.find(w=>w.buffer.spec.label==='indirect-frame-snapshot').data;
  assert.equal(upload.length,128);assert.equal(upload[123],123);assert.equal(upload[124],0);
  m.owner.discard(e);assert.throws(()=>m.encode(e),/unpoisoned/);await m.owner.dispose();
});
test('same encoder stereo views own independent frame/uniform scratch and respect capacity',async()=>{
  const m=fixture({maxFrames:2});await m.owner.prepare();const e=m.encoder(),f=m.frame();
  m.encode(e,{uniforms:f});f[123]=456;m.encode(e,{uniforms:f});f[123]=789;
  const uploads=m.writes.filter(w=>w.buffer.spec.label==='indirect-frame-snapshot');
  assert.deepEqual(uploads.map(w=>w.data[123]),[123,456]);assert.notEqual(uploads[0].buffer,uploads[1].buffer);
  const before=m.owned.length,events=m.events.length,writes=m.writes.length;
  assert.equal(m.encode(m.encoder()),false);assert.equal(m.owned.length,before);assert.equal(m.events.length,events);assert.equal(m.writes.length,writes);
  assert.equal(m.owner.status().busySlots,2);assert.equal(m.owner.status().nextTag,4);
  m.owner.discard(e);await m.owner.dispose();
});

test('optional atmospheric fields snapshot domains per view while borrowing distinct textures until retirement',async()=>{
  const m=fixture({maxFrames:2});await m.owner.prepare();const e=m.encoder();
  const domain=new Float32Array(20);domain[16]=1;domain[17]=32;
  const texture=()=>({width:64,height:32,format:'rgba32float'}),left={texture:texture(),view:{eye:'left'},domain};
  const right={texture:texture(),view:{eye:'right'},domain:domain.slice()};right.domain[0]=.032;
  assert.equal(m.encode(e,{sky:left}),true);assert.equal(m.encode(e,{sky:right}),true);domain.fill(0);right.domain.fill(0);
  const writes=m.writes.filter(w=>w.buffer.spec.label==='indirect-field-domain-snapshot');
  assert.equal(writes.length,2);assert.notEqual(writes[0].buffer,writes[1].buffer);
  assert.equal(writes[0].data[17],32);assert.equal(writes[1].data[0],Math.fround(.032));
  const groups=m.events.filter(x=>x.type==='group').map(x=>x.group.spec.entries);
  assert.ok(groups.some(entries=>entries.some(x=>x.resource===left.view)));
  assert.ok(groups.some(entries=>entries.some(x=>x.resource===right.view)));
  const pending=m.owner.afterSubmit(e);assert.equal(m.owner.status().busySlots,2);
  m.fence.resolve();await pending;await m.owner.dispose();assert.ok(m.owned.every(x=>x.destroyed===1));
});

test('malformed field packets reject before allocations, writes or encoding',async()=>{
  const m=fixture();await m.owner.prepare();
  for(const sky of [{},{texture:{width:64,height:32,format:'rgba32float'},view:{},domain:new Float32Array(19)},
    {texture:{width:32,height:32,format:'rgba32float'},view:{},domain:new Float32Array(20)},
    {texture:{width:64,height:32,format:'rgba32float'},view:{},domain:new Float32Array(20).fill(NaN)}]){
    const counts=[m.owned.length,m.writes.length,m.events.length];assert.throws(()=>m.encode(m.encoder(),{sky}));
    assert.deepEqual([m.owned.length,m.writes.length,m.events.length],counts);
  }
  await m.owner.dispose();
});
test('submit registers fence immediately; resources and idle reuse wait for completion',async()=>{
  let calls=0;const fence=deferred(),m=fixture({maxFrames:1,fence:()=>{calls++;return fence.promise;}});
  await m.owner.prepare();const e=m.encoder();m.encode(e);const before=m.owned.length;
  await assert.rejects(m.owner.dispose(),/Submit or discard/);
  const done=m.owner.afterSubmit(e);assert.equal(calls,1);assert.equal(m.owner.status().busySlots,1);
  assert.equal(m.encode(m.encoder()),false);assert.throws(()=>m.owner.discard(e),/Submitted/);
  fence.resolve();await done;assert.equal(m.owner.status().busySlots,0);
  const next=m.encoder();m.encode(next);assert.equal(m.owned.length,before);m.owner.discard(next);
  await m.owner.dispose();assert.ok(m.owned.every(r=>r.destroyed===1));
});
test('malformed dimensions, geometry, aliasing and actual frame length fail before allocation/encoding',async()=>{
  const m=fixture();await m.owner.prepare();const before=m.owned.length;
  for(const extra of [{uniforms:new Float32Array(123)},{width:64},{renderOrigin:[NaN,0,0]},
    {geometry:{...m.geometry,terrain:{buffer:{},epoch:{}}}},{targetWidth:69},
    {views:{...m.views,fxTempView:m.views.fxScratchView}}])assert.throws(()=>m.encode(m.encoder(),extra));
  assert.equal(m.owned.length,before);assert.equal(m.events.length,0);await m.owner.dispose();
});
test('partial encoding poisons entire encoder until discarded, never falls back on it',async()=>{
  const m=fixture();await m.owner.prepare();const e=m.encoder(()=>true);assert.throws(()=>m.encode(e),/encode failed/);
  assert.equal(m.owner.status().busySlots,1);assert.throws(()=>m.encode(e),/unpoisoned/);
  assert.throws(()=>m.owner.afterSubmit(e),/Discard/);m.owner.discard(e);assert.equal(m.owner.status().busySlots,0);
  await m.owner.dispose();
});
test('failed queue fence quarantines buffers until device loss, including synchronous failure',async()=>{
  const m=fixture({maxFrames:1,fence:()=>{throw Error('queue failed');}});await m.owner.prepare();const e=m.encoder();m.encode(e);
  const done=m.owner.afterSubmit(e);const rejection=assert.rejects(done,/queue failed/);await turn();
  assert.equal(m.owner.status().busySlots,1);assert.equal(m.owned.filter(r=>r.destroyed).length,0);
  const retired=m.owner.dispose();await turn();assert.equal(m.owned.filter(r=>r.destroyed).length,0);
  m.lost.resolve({reason:'unknown'});await rejection;await assert.rejects(retired,AggregateError);
  assert.ok(m.owned.every(r=>r.destroyed===1));
});
test('close during compilation cancels remaining preparation and releases partial constants after failure',async()=>{
  const gate=deferred(),m=fixture({compile:()=>gate.promise});const prepared=m.owner.prepare();const rejected=assert.rejects(prepared,/closed/);
  const retired=m.owner.dispose();gate.resolve();await rejected;await retired;assert.equal(m.compiles.length,1);
  const failed=fixture({failResource:s=>s.label==='indirect-unused-field'});await assert.rejects(failed.owner.prepare(),/allocation/);
  assert.equal(failed.owner.status().ready,false);await failed.owner.dispose();assert.ok(failed.owned.every(r=>r.destroyed===1));
});
