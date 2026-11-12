import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';
import {createLocalEmitterVariantOwner} from '../rhi/local-emitter-variant-owner.mjs';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const off={headlamp:false,lineLights:false},on={headlamp:true,lineLights:true};
async function fixture(overrides={}){
  const h=await loadRayTransport('direct'),requests=[],holds=[];
  h.window.EngineLocalEmitterAbsence={build:buildLocalEmitterAbsenceSource};
  h.window.EngineLocalEmitterVariantOwner={create:createLocalEmitterVariantOwner};
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),
    {window:h.window,GPUShaderStage:{COMPUTE:4},performance,console:{info(){}}});
  let hold=false,holdBase=false,fail=false;
  const device={createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>({descriptor})};
  const descriptors=[];
  device.createShaderModule=descriptor=>({...descriptor,getCompilationInfo:async()=>({messages:[]})});
  device.createComputePipelineAsync=async descriptor=>{descriptors.push(descriptor);return {code:descriptor.compute.module.code,descriptor};};
  const pipelineCache={async getCompute(_device,r){
    const p={code:r.code,entryPoint:r.entryPoint,bindGroups:r.bindGroups};requests.push(p);
    if(fail&&r.code.includes('fn headlampShadow('))throw Error('mock variant driver failure');
    if(hold&&r.code.includes('fn headlampShadow(')||holdBase&&r.entryPoint==='specularMain'&&r.code.includes('localEmitterAbsenceSource:'))
      await new Promise(resolve=>holds.push(resolve));
    r.assertOpen();return p;
  }};
  const options={maxSpheres:32,sceneBuffers:{},sceneTextures:{},primaryTransmission:false,primaryWater:false,
    worldGeometry:false,orbitalGeometry:false,cloudTransport:false,localEmitterDemand:true,pipelineCache,...overrides};
  const api=await h.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,options);
  return {api,requests,holds,h,descriptors,fail(){fail=true;},hold(){hold=true;},holdBase(){holdBase=true;},release(){hold=false;holdBase=false;for(const done of holds.splice(0))done();}};
}
async function publish(f,p){f.api.beginLocalEmitterFrame({realFrame:true,...p});await f.api.whenLocalEmitterPrepared();return f.api.beginLocalEmitterFrame({realFrame:true,...p});}

test('initial OFF is primed, variants use same layouts and unchanged stages never recompile',async()=>{
  const f=await fixture(),s=f.api.getEffectiveLocalEmitterSnapshot();assert.equal(s.usable,true);assert.deepEqual(s.effectivePolicy,off);
  const initial=f.api.pipelines.directLighting,trace=f.api.pipelines.trace,count=f.requests.length;
  assert.ok(!initial.code.includes('fn headlampShadow('));assert.ok(!initial.code.includes('fn shadeLineLights('));
  const onSnapshot=await publish(f,on);assert.equal(onSnapshot.usable,true);
  const enabled=f.api.pipelines.directLighting;assert.ok(enabled.code.includes('fn headlampShadow('));
  assert.ok(enabled.code.includes('fn shadeLineLights('));assert.deepEqual(enabled.bindGroups,initial.bindGroups);
  assert.equal(f.api.pipelines.trace,trace);assert.equal(f.requests.length,count+1);
  await publish(f,off);assert.equal(f.api.pipelines.directLighting,initial);
  await publish(f,on);assert.equal(f.api.pipelines.directLighting,enabled);assert.equal(f.requests.length,count+1);
  await f.api.stopCompilation();
});

test('rapid reversion cannot publish late ON, generated frames retain snapshot',async()=>{
  const f=await fixture();f.hold();
  const initial=f.api.pipelines.directLighting;
  let s=f.api.beginLocalEmitterFrame({realFrame:true,...on});assert.deepEqual(s.effectivePolicy,off);await tick();
  s=f.api.beginLocalEmitterFrame({realFrame:true,...off});assert.equal(s.usable,true);
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:false,...on}),s);
  f.release();await tick();assert.equal(f.api.pipelines.directLighting,initial);
  assert.deepEqual(f.api.getEffectiveLocalEmitterSnapshot().effectivePolicy,off);await f.api.stopCompilation();
});

test('new reflection leaves require complete publication before ON dispatch',async()=>{
  const f=await fixture();await publish(f,on);
  const view=f.api.pipelines;f.hold();
  await f.api.compileReflectionPasses({skipGlossy:false,skipIndirect:true,skipSpecular:false});
  assert.equal(f.api.pipelines,view);assert.equal(view.specularLighting,undefined);
  assert.equal(f.api.hasReflectionPasses({skipIndirect:true}),false);
  const before=f.requests.length,s=f.api.beginLocalEmitterFrame({realFrame:true,...on});assert.equal(s.usable,true);
  assert.deepEqual(s.effectivePolicy,off);assert.equal(s.published,false);
  const fallback=f.api.pipelines;assert.ok(!fallback.specularLighting.code.includes('fn headlampShadow('));
  await tick();f.release();await f.api.whenLocalEmitterPrepared();
  assert.equal(f.api.pipelines,fallback,'completion cannot change second-eye view');
  const ready=f.api.beginLocalEmitterFrame({realFrame:true,...on});assert.equal(ready.usable,true);
  assert.ok(f.api.pipelines.specularLighting.code.includes('fn headlampShadow('));
  assert.ok(f.api.pipelines.glossyLighting.code.includes('fn headlampShadow('));assert.ok(f.requests.length>before);
  await f.api.stopCompilation();
});

test('unfinished optional base compilation neither freezes core nor appears between eyes',async()=>{
  const f=await fixture();await publish(f,on);f.holdBase();
  const compiling=f.api.compileReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
  await tick();assert.equal(f.holds.length,1);
  const s=f.api.beginLocalEmitterFrame({realFrame:true,...on}),view=f.api.pipelines;
  assert.equal(s.usable,true);assert.deepEqual(s.effectivePolicy,on);assert.equal(view.specularLighting,undefined);
  f.release();await compiling;
  assert.equal(f.api.pipelines,view);assert.equal(f.api.hasReflectionPasses({skipGlossy:true,skipIndirect:true}),false);
  assert.equal(f.api.beginLocalEmitterFrame({realFrame:false,...on}),s);
  await f.api.stopCompilation();
});

test('cloud publication rechecks bank and blocks stale handles until complete',async()=>{
  const f=await fixture({worldGeometry:true,globalRelief:true});await publish(f,on);
  f.api.setCloudTransportDemand(true);await tick();assert.equal(f.api.publishCloudTransport(),true);
  assert.throws(()=>f.api.pipelines.directLighting,/not published/);
  const s=f.api.beginLocalEmitterFrame({realFrame:true,...on});assert.equal(s.usable,true);assert.deepEqual(s.effectivePolicy,off);
  await f.api.whenLocalEmitterPrepared();assert.equal(f.api.beginLocalEmitterFrame({realFrame:true,...on}).usable,true);
  await f.api.stopCompilation();
});

test('disposal drains an in-flight variant and no late handle can publish',async()=>{
  const f=await fixture();f.hold();f.api.beginLocalEmitterFrame({realFrame:true,...on});await tick();
  let done=false;const stop=f.api.stopCompilation().then(()=>done=true);await tick();assert.equal(done,false);
  f.release();await stop;assert.equal(f.api.getLocalEmitterStatus().state,'disposed');
  assert.throws(()=>f.api.beginLocalEmitterFrame({realFrame:true,...off}));assert.throws(()=>f.api.pipelines.directLighting);
});

test('variant error is explicit and repeated frame requests never auto retry',async()=>{
  const f=await fixture(),initial=f.api.pipelines.directLighting;f.fail();
  f.api.beginLocalEmitterFrame({realFrame:true,...on});await assert.rejects(f.api.whenLocalEmitterPrepared(),/driver failure/);
  const count=f.requests.length,s=f.api.beginLocalEmitterFrame({realFrame:true,...on});
  assert.deepEqual(s.effectivePolicy,off);assert.equal(f.api.getLocalEmitterStatus().state,'error');
  assert.equal(f.api.pipelines.directLighting,initial);await tick();assert.equal(f.requests.length,count);
  await f.api.stopCompilation();
});

test('wet Glass and uncached variants reuse original explicit layout objects',async()=>{
  const f=await fixture({primaryTransmission:true,primaryWater:true,pipelineCache:null});
  await f.api.compileReflectionPasses();await publish(f,off);
  if(f.api.pipelines.indirect.code.includes('fn shadeInternal(')){
    assert.ok(!f.api.pipelines.indirect.code.includes('fn headlampShadow('));
    assert.ok(f.api.getEffectiveLocalEmitterSnapshot().pipelines.some(p=>p.passId==='indirect'));
  }
  const before=f.api.pipelines.glassLighting,layout=before.descriptor.layout;
  assert.ok(!before.code.includes('fn headlampShadow('));
  await publish(f,on);const after=f.api.pipelines.glassLighting;
  assert.equal(after.descriptor.layout,layout);assert.ok(after.code.includes('fn headlampShadow('));
  assert.ok(f.api.pipelines.specularLighting.code.includes('fn headlampShadow('));
  if(f.api.pipelines.indirect.code.includes('fn shadeInternal('))assert.ok(f.api.pipelines.indirect.code.includes('fn headlampShadow('));
  assert.throws(()=>f.api.prepareIndirectContinuation(),/does not admit/);
  assert.throws(()=>f.api.prepareSkyIndirect(),/does not admit/);
  assert.throws(()=>f.api.preparePointSkyIndirect({}),/does not admit/);
  await f.api.stopCompilation();
});

test('default stays canonical and incompatible modes reject',async()=>{
  const f=await fixture({localEmitterDemand:false});assert.equal(f.api.getLocalEmitterStatus(),null);
  assert.ok(f.api.pipelines.directLighting.code.includes('fn headlampShadow('));await f.api.stopCompilation();
  for(const flag of ['localShadowQueries','primarySkyQueries','secondaryTransportOrigins','progressiveCore','primaryGlassDemand'])
    await assert.rejects(fixture({[flag]:true}),/ordinary non-progressive/);
});
