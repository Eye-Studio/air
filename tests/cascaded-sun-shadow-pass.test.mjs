import test from 'node:test';
import assert from 'node:assert/strict';
import { createCascadedSunShadowPass } from '../rhi/cascaded-sun-shadow-pass.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { createFocusedSunShadowFrame } from '../engine/render/focused-sun-shadow-frame.mjs';
import {
  STATIC_SUN_SHADOW_DEPTH_WGSL,
  STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL,
  STATIC_SUN_SHADOW_INSTANCE_LAYOUT,
  STATIC_SUN_SHADOW_VERTEX_LAYOUT,
} from '../shaders/webgpu/static-sun-shadow.mjs';

// Actual static depth owners run against this mock; no replacement owner,
// pipeline execution or GPU-validation claim is hidden in these lifecycle tests.
globalThis.GPUBufferUsage={COPY_DST:8,INDEX:16,VERTEX:32,UNIFORM:64};
globalThis.GPUTextureUsage={TEXTURE_BINDING:4,RENDER_ATTACHMENT:16};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const resource=descriptor=>({descriptor,destroys:0,destroy(){this.destroys++;}});
const borrowed=(usage,size)=>({...resource({}),usage,size,mapState:'unmapped'});
const geometry=()=>({vertexBuffer:borrowed(32,128),indexBuffer:borrowed(16,24),indexCount:6});
const options={bounds:{min:[-160,-1,-160],max:[160,40,160]},axes:[[1,0,0],[0,1,0],[0,0,1]],worldSun:[.3,1,.2]};
const frames=()=>({frame:createStaticSunShadowFrame(options),nearFrame:createFocusedSunShadowFrame({...options,
  receiverBounds:{min:[-24,-1,-24],max:[24,7,24]}})});

function fixture({fail=null,fence=()=>Promise.resolve()}={}) {
  const buffers=[],textures=[],writes=[],passes=[],pipelines=[],shaders=[],loss=deferred();
  let fenceCalls=0,compileCalls=0,writeCalls=0,bufferCalls=0,groupCalls=0,passCalls=0,drawCalls=0;
  const fault=(stage,index)=>{if(fail?.stage===stage&&fail.index===index)throw Error(stage+' failed '+index);};
  const device={limits:{maxTextureDimension2D:8192},lost:loss.promise,
    queue:{writeBuffer(buffer,offset,data){writes.push({buffer,offset,data:new Float32Array(data)});fault('write',++writeCalls);},
      onSubmittedWorkDone(){return fence(fenceCalls++);}},
    createShaderModule(descriptor){shaders.push(descriptor);return {getCompilationInfo:async()=>({messages:[]})};},
    async createRenderPipelineAsync(descriptor){pipelines.push(descriptor);fault('compile',++compileCalls);return {getBindGroupLayout:()=>({})};},
    createTexture(descriptor){const t=resource(descriptor);t.createView=()=>({texture:t});textures.push(t);return t;},
    createBuffer(descriptor){fault('buffer',++bufferCalls);const b=resource(descriptor);buffers.push(b);return b;},
    createBindGroup(descriptor){fault('group',++groupCalls);return {descriptor};}};
  const encoder=()=>({beginRenderPass(descriptor){
    fault('pass',++passCalls);const calls=[];passes.push({descriptor,calls});
    return Object.fromEntries(['setPipeline','setBindGroup','setVertexBuffer','setIndexBuffer','drawIndexed','end'].map(name=>
      [name,(...args)=>{calls.push([name,...args]);if(name==='drawIndexed')fault('draw',++drawCalls);} ]));
  }});
  return {device,buffers,textures,writes,passes,pipelines,shaders,loss,encoder,fenceCalls:()=>fenceCalls};
}
const allOwned=f=>[...f.textures,...f.buffers];
const assertDestroyed=(f,count=1)=>{for(const r of allOwned(f))assert.equal(r.destroys,count);};

test('two actual owners allocate far2048+near1024 and draw ALL identical borrowed indexed32B geometry',async()=>{
  const f=fixture(),owner=await createCascadedSunShadowPass(f.device),meshes=Array.from({length:16},geometry),input=frames();
  assert.deepEqual(f.textures.map(t=>t.descriptor.size),[[2048,2048],[1024,1024]]);
  assert.deepEqual(f.buffers.map(b=>b.descriptor.size),[64,64]);
  for(const t of f.textures){assert.equal(t.descriptor.format,'depth32float');assert.equal(t.descriptor.usage,20);}
  assert.deepEqual(f.shaders.map(s=>s.code),[
    STATIC_SUN_SHADOW_DEPTH_WGSL,STATIC_SUN_SHADOW_DEPTH_WGSL,
  ]);
  assert.deepEqual(f.pipelines.map(p=>p.vertex.buffers),[
    [STATIC_SUN_SHADOW_VERTEX_LAYOUT],[STATIC_SUN_SHADOW_VERTEX_LAYOUT],
  ]);
  owner.beginFrame();const encoder=f.encoder(),snapshot=owner.encode(encoder,{geometry:meshes,...input});
  assert.equal(snapshot.resolution,2048);assert.equal(snapshot.near.resolution,1024);
  assert.equal(snapshot.view.texture,f.textures[0]);assert.equal(snapshot.near.view.texture,f.textures[1]);
  assert.equal(snapshot.enabled,true);assert.equal(snapshot.near.enabled,true);assert.ok(Object.isFrozen(snapshot));
  assert.equal(f.passes.length,2);assert.equal(f.writes.length,2);assert.notEqual(f.writes[0].buffer,f.writes[1].buffer);
  for(const pass of f.passes){
    assert.equal(pass.descriptor.depthStencilAttachment.depthLoadOp,'clear');
    assert.equal(pass.descriptor.depthStencilAttachment.depthClearValue,1);
    assert.deepEqual(pass.calls.filter(c=>c[0]==='setVertexBuffer').map(c=>c[2]),meshes.map(m=>m.vertexBuffer));
    assert.deepEqual(pass.calls.filter(c=>c[0]==='setIndexBuffer').map(c=>c.slice(1)),meshes.map(m=>[m.indexBuffer,'uint32']));
    assert.deepEqual(pass.calls.filter(c=>c[0]==='drawIndexed').map(c=>c[1]),Array(16).fill(6));
    assert.equal(pass.calls.at(-1)[0],'end');
  }
  assert.deepEqual(f.writes[0].data,input.frame.matrix);assert.deepEqual(f.writes[1].data,input.nearFrame.matrix);
  input.frame.matrix.fill(99);snapshot.near.matrix.fill(88);
  assert.notEqual(f.writes[0].data[0],99);assert.notEqual(f.writes[1].data[0],88);
  await owner.afterSubmit(encoder);await owner.dispose();assertDestroyed(f);
  for(const m of meshes)assert.equal(m.vertexBuffer.destroys+m.indexBuffer.destroys,0);
});

test('near cascade receives the same immutable instanced caster list as far',async()=>{
  const f=fixture(),owner=await createCascadedSunShadowPass(f.device,{instanced:true}),input=frames();
  assert.equal(f.shaders[1].code,STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL);
  assert.deepEqual(f.pipelines[3].vertex.buffers,[STATIC_SUN_SHADOW_VERTEX_LAYOUT,STATIC_SUN_SHADOW_INSTANCE_LAYOUT]);
  const ground=geometry(),trees=geometry(),instanceBuffer=borrowed(32,48);
  const geometryList=[ground,{...trees,instanceBuffer,instanceCount:3}];
  owner.beginFrame();const encoder=f.encoder();
  const snapshot=owner.encode(encoder,{geometry:geometryList,...input});
  assert.equal(snapshot.enabled,true);assert.equal(snapshot.near.enabled,true);
  assert.equal(f.passes.length,2);
  for(const pass of f.passes){
    assert.deepEqual(pass.calls.filter(c=>c[0]==='drawIndexed'),[
      ['drawIndexed',6],
      ['drawIndexed',6,3],
    ]);
    assert.deepEqual(pass.calls.filter(c=>c[0]==='setVertexBuffer'&&c[1]===1),[
      ['setVertexBuffer',1,instanceBuffer],
    ]);
  }
  assert.equal(instanceBuffer.destroys,0);
  owner.discard(encoder);await owner.dispose();assertDestroyed(f);
});

test('far-only null/disabled near emits no near draw/write, and both-off never advertises stale active maps',async()=>{
  const f=fixture(),owner=await createCascadedSunShadowPass(f.device),mesh=geometry();
  owner.beginFrame();let encoder=f.encoder();const active=owner.encode(encoder,{geometry:mesh,...frames()});await owner.afterSubmit(encoder);
  for(const mode of ['null','disabled','both-off']){
    const input=frames();if(mode==='null')input.nearFrame=null;
    if(mode==='disabled')input.nearFrame.enabled=false;
    if(mode==='both-off'){input.frame.enabled=false;input.nearFrame=null;}
    owner.beginFrame();encoder=f.encoder();const before=f.passes.length,writes=f.writes.length;
    const snapshot=owner.encode(encoder,{geometry:mesh,...input});
    assert.equal(snapshot.near.enabled,false);assert.equal(snapshot.near.view,active.near.view);
    assert.equal(snapshot.enabled,mode!=='both-off');
    assert.equal(f.passes.length-before,mode==='both-off'?0:1);assert.equal(f.writes.length-writes,mode==='both-off'?0:1);
    await owner.afterSubmit(encoder);
  }
  await owner.dispose();assertDestroyed(f);
});

test('pending/mismatched encoders block overwrite, submission and disposal until exact discard',async()=>{
  const f=fixture(),owner=await createCascadedSunShadowPass(f.device),a=f.encoder(),b=f.encoder();
  owner.discard(null);owner.beginFrame();owner.encode(a,{geometry:geometry(),...frames()});
  assert.throws(()=>owner.beginFrame(),/pending/);assert.throws(()=>owner.encode(b,{geometry:geometry(),...frames()}));
  assert.throws(()=>owner.afterSubmit(b),/mismatch/);assert.throws(()=>owner.discard(b),/mismatch/);
  await assert.rejects(owner.dispose(),/Submit\/discard/);assertDestroyed(f,0);
  owner.discard(a);owner.discard(a);owner.beginFrame();owner.encode(b,{geometry:geometry(),...frames()});
  await owner.afterSubmit(b);assert.throws(()=>owner.afterSubmit(b),/mismatch/);
  await owner.dispose();assertDestroyed(f);assert.throws(()=>owner.beginFrame(),/closed/);
});

test('partial encode at far/near write, pass or draw requires discard and releases BOTH owners for reuse',async()=>{
  for(const fail of [{stage:'write',index:1},{stage:'write',index:2},{stage:'pass',index:2},{stage:'draw',index:2}]){
    const f=fixture({fail}),owner=await createCascadedSunShadowPass(f.device),encoder=f.encoder();
    owner.beginFrame();assert.throws(()=>owner.encode(encoder,{geometry:geometry(),...frames()}),/failed/);
    assert.throws(()=>owner.afterSubmit(encoder),/incomplete/);assert.throws(()=>owner.beginFrame(),/pending/);
    await assert.rejects(owner.dispose(),/Submit\/discard/);assertDestroyed(f,0);
    for(const pass of f.passes)assert.equal(pass.calls.at(-1)[0],'end');
    owner.discard(encoder);owner.beginFrame();const next=f.encoder();owner.encode(next,{geometry:geometry(),...frames()});
    await owner.afterSubmit(next);await owner.dispose();assertDestroyed(f);
  }
});

test('admission failure before far or after successful far still reserves wrapper until explicit discard',async()=>{
  for(const patch of [{geometry:[]},{nearFrame:{enabled:true,matrix:new Float32Array(15)}}]){
    const f=fixture(),owner=await createCascadedSunShadowPass(f.device),encoder=f.encoder();owner.beginFrame();
    assert.throws(()=>owner.encode(encoder,{geometry:geometry(),...frames(),...patch}));
    assert.equal(f.passes.length,patch.geometry?0:1);
    assert.throws(()=>owner.afterSubmit(encoder),/incomplete/);await assert.rejects(owner.dispose());
    owner.discard(encoder);await owner.dispose();assertDestroyed(f);
  }
});

test('submission permits next-frame writes before completion; disposal waits for EACH map fence',async()=>{
  const gates=[deferred(),deferred()],f=fixture({fence:i=>gates[i%2].promise}),owner=await createCascadedSunShadowPass(f.device);
  owner.beginFrame();const a=f.encoder();owner.encode(a,{geometry:geometry(),...frames()});
  const completion=owner.afterSubmit(a);await Promise.resolve();assert.equal(f.fenceCalls(),2);
  owner.beginFrame();const b=f.encoder();owner.encode(b,{geometry:geometry(),...frames()});owner.discard(b);
  const disposal=owner.dispose();await Promise.resolve();assert.equal(f.fenceCalls(),4);assertDestroyed(f,0);
  gates[0].resolve();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.textures[0].destroys,1);assert.equal(f.buffers[0].destroys,1);
  assert.equal(f.textures[1].destroys,0);assert.equal(f.buffers[1].destroys,0);
  gates[1].resolve();await completion;await disposal;await owner.dispose();assertDestroyed(f);
});

test('rejected submission fences quarantine both maps until device loss and prohibit more frames',async()=>{
  const gate=deferred(),f=fixture({fence:()=>gate.promise}),owner=await createCascadedSunShadowPass(f.device);
  owner.beginFrame();const encoder=f.encoder();owner.encode(encoder,{geometry:geometry(),...frames()});
  const completion=owner.afterSubmit(encoder);gate.reject(Error('fence failed'));
  await assert.rejects(completion,/fence failed/);assert.equal(f.fenceCalls(),2);
  assert.throws(()=>owner.beginFrame(),/fence failed/);
  await assert.rejects(owner.dispose(),error=>error instanceof AggregateError&&error.errors.length===2);
  assert.equal(f.fenceCalls(),4);assertDestroyed(f,0);
  f.loss.resolve();await new Promise(resolve=>setImmediate(resolve));assertDestroyed(f);
});

test('near initialization failures dispose far and any partially allocated near resources',async()=>{
  for(const fail of [{stage:'compile',index:2},{stage:'buffer',index:2},{stage:'group',index:2}]){
    const f=fixture({fail});await assert.rejects(createCascadedSunShadowPass(f.device),/failed/);
    assert.equal(f.pipelines.length,2);assertDestroyed(f);
  }
  const f=fixture({fail:{stage:'compile',index:1}});await assert.rejects(createCascadedSunShadowPass(f.device),/failed/);
  assert.equal(allOwned(f).length,0);
});

test('opt-in near admission issues contiguous firstInstance runs; far stays full list',async()=>{
  const f=fixture(),owner=await createCascadedSunShadowPass(f.device,{instanced:true}),input=frames();
  const ground=geometry(),trees=geometry(),instanceBuffer=borrowed(32,64);
  const offsets=new Float32Array([0,0,0, 5000,0,0, 8,0,0, 6000,0,0]);
  const geometryList=[ground,{
    ...trees,instanceBuffer,instanceCount:4,instanceOffsets:offsets,
    treeBounds:{min:[-2,0,-2],max:[2,8,2]},nearCasterAdmission:true,
  }];
  owner.beginFrame();const encoder=f.encoder();
  const snapshot=owner.encode(encoder,{geometry:geometryList,...input});
  assert.equal(snapshot.enabled,true);assert.equal(snapshot.near.enabled,true);
  assert.equal(f.passes.length,2);
  assert.deepEqual(f.passes[0].calls.filter(c=>c[0]==='drawIndexed'),[
    ['drawIndexed',6],
    ['drawIndexed',6,4],
  ]);
  assert.deepEqual(f.passes[1].calls.filter(c=>c[0]==='drawIndexed'),[
    ['drawIndexed',6],
    ['drawIndexed',6,1,0,0,0],
    ['drawIndexed',6,1,0,0,2],
  ]);
  assert.equal(instanceBuffer.destroys,0);
  owner.discard(encoder);await owner.dispose();assertDestroyed(f);
});

test('without nearCasterAdmission flag near still draws the full immutable instance list',async()=>{
  const f=fixture(),owner=await createCascadedSunShadowPass(f.device,{instanced:true}),input=frames();
  const ground=geometry(),trees=geometry(),instanceBuffer=borrowed(32,48);
  const geometryList=[ground,{...trees,instanceBuffer,instanceCount:3,instanceOffsets:new Float32Array(9)}];
  owner.beginFrame();const encoder=f.encoder();
  owner.encode(encoder,{geometry:geometryList,...input});
  for(const pass of f.passes){
    assert.deepEqual(pass.calls.filter(c=>c[0]==='drawIndexed'),[
      ['drawIndexed',6],
      ['drawIndexed',6,3],
    ]);
  }
  owner.discard(encoder);await owner.dispose();assertDestroyed(f);
});
