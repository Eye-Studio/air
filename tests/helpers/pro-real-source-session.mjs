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
  const context=vm.createContext({window,GPUShaderStage:{COMPUTE:4},performance,
    console:{info(){},error(){}}});
  for(const file of ['webgpu-pipeline-cache.js','webgpu-pro-pipelines.js']) {
    vm.runInContext(readFileSync(new URL('../../rhi/'+file,import.meta.url),'utf8'),context);
  }
  let modules=0,pipelines=0;const codes=[];
  const device={lost:new Promise(()=>{}),limits:{maxBindGroups:4,maxStorageTexturesPerShaderStage:8,maxStorageBuffersPerShaderStage:9},
    createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>descriptor,
    createShaderModule(descriptor){modules++;codes.push(descriptor.code);return{getCompilationInfo:async()=>({messages:[]})};},
    async createComputePipelineAsync(descriptor){pipelines++;return{descriptor};}};
  const cache=window.EngineWebGPUPipelineCache.create();
  const create=options=>window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
    {maxSpheres:32,sceneBuffers:{},sceneTextures:{},primaryTransmission:false,
      primaryWater:false,worldGeometry:false,globalRelief:false,cloudTransport:false,
      pipelineCache:cache,...options});
  return {window,create,cache,device,codes,get modules(){return modules;},get pipelines(){return pipelines;},
    snapshot:()=>({...cache.snapshot(device),observedModuleCalls:modules,observedPipelineCalls:pipelines})};
}
