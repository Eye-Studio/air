import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createWebGPUSkyIndirect,skyIndirectBakeBindGroups,matchesSkyIndirectFrame} from '../rhi/webgpu-sky-indirect.mjs';
const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,
  orbitalGeometry:false,primaryWater:false,globalRelief:false,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
const caps={worldGeometry:true,globalRelief:false,cloudTransport:false};
const qualification={modelRevision:'test-v1',bodyId:'earth',radius:6371000,atmosphereDensity:1,
  atmosphereThickness:1,resolution:[64,32],anchorAltitudeRange:[9,11],radiusMeters:16,
  upOffsetRange:[-4,4],sunElevationRange:[2,89]};
const descriptor={enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
  modelRevision:'test-v1',bodyId:'earth',bodyCenter:[0,-6371000,0],radius:6371000,anchor:[0,10,0],
  east:[1,0,0],up:[0,1,0],north:[0,0,1],sunDirection:[Math.SQRT1_2,Math.SQRT1_2,0],
  sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]};
test.before(()=>{globalThis.GPUShaderStage={COMPUTE:4};globalThis.GPUBufferUsage={UNIFORM:64,STORAGE:128,COPY_DST:8};
  globalThis.GPUTextureUsage={STORAGE_BINDING:8,TEXTURE_BINDING:4};});
test.after(()=>{delete globalThis.GPUShaderStage;delete globalThis.GPUBufferUsage;delete globalThis.GPUTextureUsage;});
function fixture({failCompile=false,failConsumer=false,maxResources=3}={}){
  const events=[],resources=[],compiles=[],layouts=[];let finishFence;
  const fence=new Promise(resolve=>{finishFence=resolve;});
  const resource=spec=>{const r={spec,destroyed:false,createView:()=>({r}),destroy(){r.destroyed=true;}};resources.push(r);return r;};
  const device={lost:new Promise(()=>{}),queue:{writeBuffer(){},onSubmittedWorkDone:()=>fence},
    createBuffer:resource,createTexture:resource,createBindGroup:spec=>({spec}),
    createBindGroupLayout:spec=>{layouts.push(spec);return {spec};},createPipelineLayout:spec=>({spec})};
  const owner=createWebGPUSkyIndirect({device,canonical,capabilities:caps,qualification,maxResources,
    sceneLayout:{scene:true},indirectLayout:{indirect:true},selectStageModuleSource:selector.selectStageModuleSource,
    functionRange:selector.functionRange,compile:async request=>{compiles.push(request);if(failCompile)throw Error('compile failure');return {entry:request.entryPoint};}});
  const encoder={beginComputePass({label}){events.push(label);return {setPipeline(p){if(failConsumer&&p.entry==='indirectMain')throw Error('encode failure');},
    setBindGroup(slot){events.push(slot);},dispatchWorkgroups(){events.push('dispatch');},end(){events.push('end');}};}};
  const encode=(extra={})=>owner.encode({encoder,descriptor,renderOrigin:[0,0,0],maxDistance:16,
    sceneGroup:{},indirectGroup:{},groupsX:2,groupsY:3,...extra});
  return {owner,encode,encoder,events,resources,compiles,layouts,finishFence};
}

test('optional indirect variant prepares once, bakes before G2 consumer, and pins until submission fence',async()=>{
  const m=fixture();assert.equal(m.encode(),false);assert.equal(m.resources.length,0);
  await Promise.all([m.owner.prepare(),m.owner.prepare()]);assert.equal(m.compiles.length,2);
  assert.deepEqual(m.layouts.slice(0,2),skyIndirectBakeBindGroups());
  assert.equal(m.encode(),true);assert.deepEqual(m.events,['frame-sky-radiance-bake',0,1,'dispatch','end',
    'pro-indirect-admitted-sky',0,1,2,'dispatch','end']);
  assert.equal(m.owner.status().pendingEncoders,1);
  await assert.rejects(m.owner.dispose(),/Discard or submit/);
  const submitted=m.owner.afterSubmit(m.encoder);assert.equal(m.owner.status().pendingEncoders,0);
  assert.equal(m.owner.status().field.liveTickets,1);
  const disposing=m.owner.dispose();assert.ok(m.resources.every(r=>!r.destroyed));
  m.finishFence();await submitted;await disposing;assert.ok(m.resources.every(r=>r.destroyed));
});

test('unsupported frames and saturated slots retain canonical fallback without allocations or extra compilation',async()=>{
  const m=fixture({maxResources:1});await m.owner.prepare();
  for(const change of [{modelRevision:'other'},{sunEnabled:false},{sunDirection:[1,0,0]},{atmosphereDensity:2}])
    assert.equal(m.encode({descriptor:{...descriptor,...change}}),false);
  assert.equal(m.resources.length,0);assert.equal(m.encode(),true);assert.equal(m.encode(),false);
  assert.equal(m.owner.status().field.allocations,1);assert.equal(m.compiles.length,2);
  m.owner.discard(m.encoder);assert.equal(m.owner.status().field.liveTickets,0);await m.owner.dispose();
});

test('failed preparation is latched and a partially encoded frame requires explicit discard',async()=>{
  const failed=fixture({failCompile:true});await assert.rejects(failed.owner.prepare(),/compile failure/);
  await assert.rejects(failed.owner.prepare(),/compile failure/);assert.equal(failed.compiles.length,1);
  assert.equal(failed.encode(),false);await failed.owner.dispose();
  const partial=fixture({failConsumer:true});await partial.owner.prepare();assert.throws(()=>partial.encode(),/encode failure/);
  assert.equal(partial.owner.status().field.liveTickets,1);partial.owner.discard(partial.encoder);
  await partial.owner.dispose();assert.ok(partial.resources.every(r=>r.destroyed));
});

test('production frame-target dispatcher selects one indirect path and retains canonical fallback',()=>{
  const source=readFileSync(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
  const start=source.indexOf('      dispatchProRender(');
  const method=source.slice(start,source.indexOf('      dispose: destroyFrameTextures',start)).trim().replace(/,$/,'');
  const api=vm.runInNewContext(`({${method}})`,{targetWidth:32,targetHeight:24,currentViewSlot:0,aerialComparison:null});
  const scene={},indirect={},input={descriptor,encoder:{wrong:true}},events=[];let admitted=true;
  const pro={pipelines:{indirect:{}},getDispatchPlan:()=>({passes:['indirect']}),encodeSkyIndirect(request){
    assert.equal(request.sceneGroup,scene);assert.equal(request.indirectGroup,indirect);
    assert.equal(request.groupsX,2);assert.equal(request.groupsY,3);assert.equal(request.descriptor,descriptor);
    assert.equal(request.encoder,encoder);
    events.push('variant-attempt');return admitted;
  }};
  const encoder={beginComputePass(){events.push('canonical');return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
  const options={skyIndirect:input,viewWidth:9,viewHeight:17};
  api.dispatchProRender(encoder,pro,scene,{indirect},options);assert.deepEqual(events,['variant-attempt']);
  admitted=false;api.dispatchProRender(encoder,pro,scene,{indirect},options);
  assert.deepEqual(events,['variant-attempt','variant-attempt','canonical']);
  api.dispatchProRender(encoder,pro,scene,{indirect},{viewWidth:9,viewHeight:17});
  assert.deepEqual(events,['variant-attempt','variant-attempt','canonical','canonical']);
});

test('current uploaded frame rejects stale Sun, body, atmosphere and aliased F64 render origins',()=>{
  const input={descriptor,renderOrigin:[0,0,0]},view={renderOrigin:{x:0,y:0,z:0}},u=new Float32Array(128);
  u.set(descriptor.sunDirection,40);u[43]=36;u[44]=1;u[46]=1;u[47]=1;u[48]=1;u[57]=-6371000;u[89]=6371000;
  assert.equal(matchesSkyIndirectFrame(input,u,view),true);
  for(const index of [40,41,42,43,44,46,47,48,56,57,58,60,61,62,64,89]){
    const modified=u.slice();modified[index]+=1;assert.equal(matchesSkyIndirectFrame(input,modified,view),false,index);
  }
  assert.equal(matchesSkyIndirectFrame(input,u,{renderOrigin:{x:1e-50,y:0,z:0}}),false);
});

test('disabled Sun descriptor accepts zero source power, not the retained settings value',()=>{
  const input={descriptor:{...descriptor,sunEnabled:false},renderOrigin:[0,0,0]},
    view={renderOrigin:{x:0,y:0,z:0}},u=new Float32Array(128);
  u.set(descriptor.sunDirection,40);u[46]=1;u[47]=1;u[48]=1;u[57]=-6371000;u[89]=6371000;
  assert.equal(matchesSkyIndirectFrame(input,u,view),true);
  u[43]=36;assert.equal(matchesSkyIndirectFrame(input,u,view),false);
});
