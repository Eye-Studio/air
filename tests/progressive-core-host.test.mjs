import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createProgressiveCore} from '../rhi/progressive-core.mjs';
function fixture() {
  let release; const direct = new Promise(resolve=>{release=resolve;});
  const calls=[],stages=[{id:'directLeaf',file:'direct.wgsl'}];
  const passes=['trace','direct','resolve','output','outputDof','preview','atmosphere'];
  const window={EngineProgressiveCore:{create:createProgressiveCore},EngineShaderChunks:{webgpuRay:{}},
    EngineReflectionDemand:{foldColorPasses:ids=>ids},EngineRayPassManifest:{
      createRuntimeRaySourceProvider:ray=>ray,
      buildRayPassWGSL:(_ray,id)=>id,
      buildDirectTransportWGSL:()=>({files:{'direct.wgsl':'directLeaf'},manifest:{bytesPerPixel:16}}),
      buildGlassTransportWGSL:()=>{},buildSpecularTransportWGSL:()=>{},buildGlossyTransportWGSL:()=>{},
      getGlassTransportStages:()=>[],getSpecularTransportStages:()=>[],SPECULAR_TRANSPORT_STAGES:[],DIRECT_TRANSPORT_STAGES:stages,GLOSSY_TRANSPORT_STAGES:[],
      PRO_RENDER_CORE_ORDER:['trace','direct','resolve','output'],PRO_RENDER_REFLECTION_ORDER:['specular','atmosphere'],PRO_RENDER_OPTIONAL_ORDER:[],
      PASSES:Object.fromEntries(passes.map(id=>[id,{entryPoints:{compute:'main'}}]))}};
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),
    {window,GPUShaderStage:{COMPUTE:4},console:{info(){}},performance:{now:()=>0}});
  const device={createBindGroupLayout:descriptor=>descriptor,createPipelineLayout:descriptor=>descriptor};
  const bootPasses=[];
  const onStage=(_label,work)=>work();
  onStage.setCorePass=id=>bootPasses.push(id);
  const create=progressiveCore=>window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{
    progressiveCore,onStage,maxSpheres:32,sceneBuffers:{},sceneTextures:{},worldGeometry:true,primaryWater:false,
    primaryTransmission:false,cloudTransport:false,pipelineCache:{async getCompute(_device,descriptor){
      calls.push(descriptor.code); if(descriptor.code==='directLeaf')await direct; return {id:descriptor.code};
    }}});
  return {create,calls,release,bootPasses};
}
test('actual pipeline factory returns only preview-ready; publication waits for a frame boundary',async()=>{
  const f=fixture(),api=await f.create(true);
  assert.deepEqual(f.calls,['trace','preview','output']);
  assert.equal(api.getCoreStatus().state,'preview'); assert.equal(api.isCoreReady(),false);
  assert.deepEqual(Array.from(api.getDispatchPlan().passes),['trace','preview','output']);
  assert.deepEqual(Array.from(api.getDispatchPlan({midPassIds:['glass']}).passes),['trace','preview','output']);
  const prepared=api.requestCoreCompilation();
  await Promise.resolve(); assert.equal(api.getCoreStatus().state,'compiling');
  assert.equal(api.publishCore(),false); f.release(); await prepared;
  assert.equal(api.getCoreStatus().state,'prepared');
  assert.deepEqual(Array.from(api.getDispatchPlan().passes),['trace','preview','output']);
  assert.equal(api.publishCore(),true); assert.equal(api.publishCore(),false);
  assert.equal(api.isCoreReady(),true);
  assert.deepEqual(Array.from(api.getDispatchPlan().passes),['trace','direct','atmosphere','output']);
  assert.equal(f.calls.filter(id=>id==='trace').length,1); assert.equal(f.calls.filter(id=>id==='output').length,1);
  assert.deepEqual(f.bootPasses,[]);
  await api.stopCompilation();
});
test('ordinary factory still waits for canonical core and never compiles preview',async()=>{
  const f=fixture(); let returned=false;
  const created=f.create(false).then(api=>{returned=true;return api;});
  await Promise.resolve();await Promise.resolve(); assert.equal(returned,false);
  f.release(); const api=await created;
  assert.equal(api.isCoreReady(),true); assert.equal(f.calls.includes('preview'),false);
  assert.deepEqual(f.bootPasses,f.calls);
  assert.deepEqual(Array.from(api.getDispatchPlan().passes),['trace','direct','atmosphere','output']);
  await api.stopCompilation();
});
test('stop before first submitted preview drains waiters without starting canonical work',async()=>{
  const f=fixture(),api=await f.create(true);
  const reflection=api.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
  await api.stopCompilation(); await assert.rejects(reflection,/disposed/);
  assert.deepEqual(f.calls,['trace','preview','output']); assert.equal(api.publishCore(),false);
});
test('DOF demand cannot start a compiler before the first-preview fence and canonical preparation',async()=>{
  const f=fixture(),api=await f.create(true),dof=api.ensureOutputDof();
  await Promise.resolve();assert.deepEqual(f.calls,['trace','preview','output']);
  const ready=api.requestCoreCompilation(); f.release(); await ready; await dof;
  assert.ok(f.calls.indexOf('outputDof')>f.calls.indexOf('atmosphere'));
  await api.stopCompilation();
});
test('actual upstream framegen admission forces real views through preview and first canonical publication',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  const start=app.indexOf('  const corePreparationState ='),end=app.indexOf('  const resetAccumulation =',start);
  assert.ok(start>0&&end>start);
  for(const state of ['preview','compiling','prepared','error','ready']){
    const context={rhi:{getCoreCompilationStatus:()=>({state})},forceResetAccumulation:false};
    vm.runInNewContext(app.slice(start,end),context);
    assert.equal(context.forceResetAccumulation,state!=='ready');
  }
  assert.match(app,/const shouldRenderRayFrame = resetAccumulation \|\| resetMotionBlur/);
  assert.ok(end<app.indexOf('  const skipSceneRender =',end));
});
test('lazy cloud demand cannot bypass the first-preview compiler fence',async()=>{
  const f=fixture(),api=await f.create(true);
  api.setCloudTransportDemand(true);
  await Promise.resolve();await Promise.resolve();
  assert.deepEqual(f.calls,['trace','preview','output']);
  await api.stopCompilation(); assert.equal(api.isCoreReady(),false);
});
