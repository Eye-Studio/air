import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {performance} from 'node:perf_hooks';
import {loadConformingDepthRootWitnessFixture} from './helpers/conforming-depth-root-witness.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createExactTerrainRootPipelines} from '../rhi/exact-terrain-root-pipelines.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function terrainPipelineRequiredLimits(groups,limits){
  const counts={maxUniformBuffersPerShaderStage:0,maxStorageBuffersPerShaderStage:0,
    maxSampledTexturesPerShaderStage:0,maxSamplersPerShaderStage:0,maxStorageTexturesPerShaderStage:0};
  for(const entries of groups)for(const entry of entries){
    if(!(entry.visibility&4))continue;
    if(entry.buffer)counts[entry.buffer.type==='uniform'?'maxUniformBuffersPerShaderStage':'maxStorageBuffersPerShaderStage']++;
    else if(entry.texture)counts.maxSampledTexturesPerShaderStage++;
    else if(entry.sampler)counts.maxSamplersPerShaderStage++;
    else if(entry.storageTexture)counts.maxStorageTexturesPerShaderStage++;
  }
  assert.ok(counts.maxStorageBuffersPerShaderStage<=8,'Preserve standard eight-storage-buffer route');
  for(const [name,count]of Object.entries(counts))assert.ok(count<=limits[name],'Adapter limit '+name);
  return counts;
}

async function run(dawn,destination){
  await mkdir(destination);const save=(n,v)=>writeFile(join(destination,n),typeof v==='string'?v:JSON.stringify(v,null,2),{flag:'wx'});
  const data=loadConformingDepthRootWitnessFixture(),host=await loadRayTransport('direct');
  vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:host.window});
  const resourceContracts=host.window.EngineWebGPUProPipelines.getProResourceContracts();
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const report={passed:false,errors:[],pipelineEvents:[],gpuDispatches:0,frameQualityAccepted:false,performanceAccepted:false,
    scope:'Actual driver pipeline creation only; no dispatch, frame, cold-fill, warm-hit or performance acceptance.'};
  let failure;
  try{
    await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
      const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
      report.adapter=Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]]));
      const requiredLimits=terrainPipelineRequiredLimits([resourceContracts.sceneLayout,resourceContracts.layouts.primary,
        [{visibility:4,texture:{}},{visibility:4,buffer:{type:'uniform'}}]],adapter.limits);
      report.requiredLimits=requiredLimits;const device=await adapter.requestDevice({requiredLimits});let closing=false,scoped=false;
      device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
      device.lost.then(info=>{if(!closing||info.reason!=='destroyed')report.errors.push(info.message);});
      const pendingWrites=[];
      const proxy=new Proxy(device,{get(target,key){
        if(key==='createShaderModule')return descriptor=>{
          pendingWrites.push(save(descriptor.label+'.wgsl',descriptor.code));return target.createShaderModule(descriptor);
        };
        if(key==='createComputePipelineAsync')return async descriptor=>{
          const start=performance.now();try{return await target.createComputePipelineAsync(descriptor);}
          finally{report.pipelineEvents.push({label:descriptor.label,wallMs:performance.now()-start});}
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
      try{
        device.pushErrorScope('validation');scoped=true;
        const prepared=await createExactTerrainRootPipelines({device:proxy,source:data.source,selector:host.window.EngineWgslModuleSelector,
          resourceContracts,sceneBindGroupLayout:device.createBindGroupLayout({entries:resourceContracts.sceneLayout}),
          primaryBindGroupLayout:device.createBindGroupLayout({entries:resourceContracts.layouts.primary})});
        report.compilation=prepared.compilation;
        assert.equal(await device.popErrorScope(),null);scoped=false;
        assert.equal(report.pipelineEvents.length,3);assert.deepEqual(report.errors,[]);report.passed=true;
      }finally{
        if(scoped){const error=await device.popErrorScope();if(error)report.errors.push(error.message);}
        await Promise.all(pendingWrites);await device.queue.onSubmittedWorkDone();closing=true;device.destroy();
      }
    });
  }catch(error){failure=error;report.passed=false;report.failure=String(error.stack??error);}
  finally{await save('report.json',report);}
  if(failure)throw failure;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
  if(child==='child')await run(dawn,destination);
  else{
    const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:90000,onOutput(name,bytes){logs[name].push(bytes);}});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
  }
}
