import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './ray-transport.mjs';
import { createReliefPreparationLease } from '../../rhi/relief-preparation-lease.mjs';

// Real source factories and admission/cache code; deliberately no GPU execution.
export async function realSourceSession({legacyPostRelief=false,sunLensAPI=null}={}) {
  const {window}=await loadRayTransport('specular');
  if(sunLensAPI)window.EngineSunLensTransmission=sunLensAPI;
  if(legacyPostRelief){
    const manifest=window.EngineRayPassManifest;
    window.EngineRayPassManifest={...manifest,buildRayPassWGSL(ray,pass,params){
      const oldRay=params?.globalRelief&&['resolve','output','outputDof'].includes(pass)
        ? {...ray,createRayIntersectionsWGSL:options=>ray.createRayIntersectionsWGSL({...options,globalRelief:true})}:ray;
      return manifest.buildRayPassWGSL(oldRay,pass,params);
    }};
  }
  window.EngineReliefPreparationLease={create:createReliefPreparationLease};
  const consoleHost={info(){},warn(){},error(){}};
  const context=vm.createContext({window,GPUShaderStage:{COMPUTE:4},performance,console:consoleHost});
  vm.runInContext(
    readFileSync(new URL('../../shaders/webgpu/direct-local-shadow-method3.js', import.meta.url), 'utf8'),
    context,
  );
  for(const file of ['webgpu-pipeline-cache.js','webgpu-pro-pipelines.js']) {
    vm.runInContext(readFileSync(new URL('../../rhi/'+file,import.meta.url),'utf8'),context);
  }
  let modules=0,pipelines=0;const codes=[];
  let pipelineHold=null;
  const device={lost:new Promise(()=>{}),limits:{maxBindGroups:4,maxStorageTexturesPerShaderStage:8},
    createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>descriptor,
    createShaderModule(descriptor){modules++;codes.push(descriptor.code);return{getCompilationInfo:async()=>({messages:[]})};},
    async createComputePipelineAsync(descriptor){
      pipelines++;
      if(pipelineHold)await pipelineHold.promise;
      return{descriptor,id:`pipeline-${pipelines}`};
    }};
  const cache=window.EngineWebGPUPipelineCache.create();
  const create=options=>window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
    {maxSpheres:32,sceneBuffers:{},sceneTextures:{},primaryTransmission:false,
      primaryWater:false,worldGeometry:false,globalRelief:false,cloudTransport:false,
      pipelineCache:cache,...options});
  return {
    create,cache,device,codes,window,console:consoleHost,
    get modules(){return modules;},get pipelines(){return pipelines;},
    /** Hold every subsequent fake-device pipeline compile until the returned release runs. */
    holdPipelineCompiles(){
      let resolve;
      const promise=new Promise(done=>{resolve=done;});
      pipelineHold={promise,resolve};
      return()=>{const release=pipelineHold?.resolve;pipelineHold=null;release?.();};
    },
    snapshot:()=>({...cache.snapshot(device),observedModuleCalls:modules,observedPipelineCalls:pipelines})
  };
}
