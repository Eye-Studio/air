import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {installRocketCompileCandidates} from './helpers/rocket-compile-candidates.mjs';
import {buildBodyQueryStage} from '../shaders/webgpu/body-query-stage.mjs';
const [tree,destination,variant]=process.argv.slice(2),root=resolve(tree),out=resolve(destination);
assert.ok(variant===undefined||['split','adaptive','looped','query','headlamp-off','body-query','shadow-queries'].includes(variant));
await mkdir(out,{recursive:true});
const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')).href);
const results=[];
for(const lineLighting of [false,true]){
 const h=await loadRayTransport('direct'),requests=[];let active='';
 if(variant==='shadow-queries'){
  const manifest=h.manifest,build=manifest.buildDirectTransportWGSL;
  const wrap=(ray,params)=>h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(build(ray,{...params,pruneStageFunctions:false}));
  manifest.DIRECT_TRANSPORT_STAGES=wrap(h.ray,{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
   primaryWater:false,globalRelief:true,lineLighting,cloudTransport:false}).manifest.stageCatalog;
  manifest.buildDirectTransportWGSL=wrap;
 }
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
   let code=variant==='looped'?h.ray.loopLineLightSamples(request.code):request.code;
   if(active==='directLighting' && (variant==='query'||variant==='headlamp-off')){
    if(variant==='query'){
     const before='directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);';
     assert.equal(code.split(before).length,2);
     code=code.replace(before,'directStageRecords[recordIndex].color = vec3f(intersectGravityBody(camPos, rd));');
    }else{
     const fn=h.builder.functionRange(code,'headlampShadow').text;
     code=code.replace(fn,'fn headlampShadow(pos:vec3f,normal:vec3f)->f32 { return 1.0; }');
    }
    code=h.window.EngineWgslModuleSelector.selectStageModuleSource(code,'directMain');
   }
   let descriptor={entryPoint:request.entryPoint,bindGroups:request.bindGroups};
   if(active==='directLighting'&&variant==='body-query'){
    const stage=buildBodyQueryStage(code,h.window.EngineWgslModuleSelector,request.bindGroups);
    code=stage.code;descriptor={entryPoint:stage.entryPoint,bindGroups:stage.bindGroups};
   }
   await writeFile(join(out,name+'.wgsl'),code);await writeFile(join(out,name+'.json'),JSON.stringify(descriptor,null,2));
   requests.push({name,id:active,transformed:code!==request.code,bytes:Buffer.byteLength(code),sha256:createHash('sha256').update(code).digest('hex'),
    entryPoint:descriptor.entryPoint,gravityQueries:(code.match(/intersectGravityBody\(/g)||[]).length});
   return {id:active};
  }},onStage:(_label,work)=>work()});
 assert.ok(api.isCoreReady());await api.stopCompilation();
 if(['query','headlamp-off','body-query'].includes(variant))assert.equal(requests.filter(r=>r.transformed).length,1,'Diagnostic must change exactly DirectLighting');
 results.push({lineLighting,requests});
}
await writeFile(join(out,'audit.json'),JSON.stringify({root,variant:variant??'baseline',scope:'Core source and binding capture; diagnostic variants are not production or GPU execution',results},null,2));
console.log(JSON.stringify(results.map(r=>({...r,requests:r.requests.map(({name,id,bytes,sha256,gravityQueries})=>({name,id,bytes,sha256,gravityQueries}))})),null,2));
