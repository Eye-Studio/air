import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {installRocketCompileCandidates} from './helpers/rocket-compile-candidates.mjs';
const [tree,destination,variant]=process.argv.slice(2),root=resolve(tree),out=resolve(destination);
assert.ok(variant===undefined||['split','adaptive','looped'].includes(variant));
await mkdir(out,{recursive:true});
const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')).href);
const results=[];
for(const lineLighting of [false,true]){
 const h=await loadRayTransport('direct'),requests=[];let active='';
 if(variant==='looped')installRocketCompileCandidates(h.window);
 if(variant==='split'&&lineLighting){
  installRocketCompileCandidates(h.window);
  const manifest=h.window.EngineRayPassManifest,build=manifest.buildDirectTransportWGSL;
  manifest.buildDirectTransportWGSL=(ray,params)=>{
   const graph=h.window.EngineLightingStageBuilder.splitDirectLineLighting(build(ray,{...params,pruneStageFunctions:false}));
   const select=h.window.EngineWgslModuleSelector.selectStageModuleSource;
   return {...graph,files:Object.fromEntries(Object.entries(graph.files).map(([name,code])=>[name,select(code,'directMain')]))};
  };
  manifest.DIRECT_TRANSPORT_STAGES=[manifest.DIRECT_TRANSPORT_STAGES[0],
   {id:'directLineLighting',file:'direct-line-lighting.wgsl',readonly:false},...manifest.DIRECT_TRANSPORT_STAGES.slice(1)];
 }
 for(const file of ['engine/render/reflection-demand.js','rhi/webgpu-pro-pipelines.js'])
  vm.runInNewContext(await readFile(join(root,file),'utf8'),{window:h.window,GPUShaderStage:{COMPUTE:4},performance,
   console:{info(text){if(text.startsWith('[WebGPU] compiling '))active=text.slice('[WebGPU] compiling '.length);}}});
 const device={createBindGroupLayout:d=>d,createPipelineLayout:d=>d};
 const api=await h.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,{
  maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,primaryTransmission:false,
  globalRelief:true,cloudTransport:false,lineLighting,sceneBuffers:{},sceneTextures:{},
  reliefSourceCapability:variant==='adaptive'?'single-point-v3':'full',
  pipelineCache:{async getCompute(_device,request){
   const name=`${lineLighting?'lit':'unlit'}-${active}`;
   const code=variant==='looped'?h.ray.loopLineLightSamples(request.code):request.code;
   const descriptor={entryPoint:request.entryPoint,bindGroups:request.bindGroups};
   await writeFile(join(out,name+'.wgsl'),code);await writeFile(join(out,name+'.json'),JSON.stringify(descriptor,null,2));
   requests.push({name,id:active,bytes:Buffer.byteLength(code),sha256:createHash('sha256').update(code).digest('hex'),
    entryPoint:request.entryPoint,gravityQueries:(code.match(/intersectGravityBody\(/g)||[]).length});
   return {id:active};
  }},onStage:(_label,work)=>work()});
 assert.ok(api.isCoreReady());await api.stopCompilation();results.push({lineLighting,requests});
}
await writeFile(join(out,'audit.json'),JSON.stringify({root,scope:'Exact core source and binding capture; no GPU execution',results},null,2));
console.log(JSON.stringify(results.map(r=>({...r,requests:r.requests.map(({name,id,bytes,sha256,gravityQueries})=>({name,id,bytes,sha256,gravityQueries}))})),null,2));
