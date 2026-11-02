import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';

const root=resolve(import.meta.dirname,'..'), output=resolve(process.argv[2]||'dist/tests');
const runtime=await loadRayTransport('direct');
const {window,ray,manifest}=runtime;
const marker='  window.EngineWebGPUProPipelines =';
const rhi=await readFile(resolve(root,'rhi/webgpu-pro-pipelines.js'),'utf8');
if(rhi.split(marker).length!==2) throw Error('Aerial resource-contract anchor drift');
vm.runInNewContext(rhi.replace(marker,'  window.QAAerialLayouts = AERIAL_FIELD_ENTRIES;\n'+marker),{window});
const contracts=window.EngineWebGPUProPipelines.getProResourceContracts();
const source=manifest.buildRayPassWGSL(ray,'atmosphere',{maxSpheres:32,worldGeometry:true,
  primaryWater:false,globalRelief:true,cloudTransport:false,lineLighting:false,
  primarySkyDeferred:false,pruneStageFunctions:false});
const passes=[];
for(const capability of ['full','single-point-v3']) {
  const graph=window.EngineAerialField.build(source,{reliefSourceCapability:capability});
  const code=window.EngineWgslModuleSelector.selectStageModuleSource(graph.producer,'aerialFieldMain');
  passes.push({id:capability,entryPoint:'aerialFieldMain',code,
    sha256:createHash('sha256').update(code).digest('hex')});
}
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'aerial-source-cohorts.json'),
  JSON.stringify({sceneLayout:contracts.sceneLayout,targetLayout:window.QAAerialLayouts.aerialFieldProduce,
    passes,scope:'Exact production aerial producer sources/layouts only; compilation is not dispatch, scene startup, quality or FPS.'}));
await copyFile(resolve(root,'tests/aerial-source-cohorts-gpu.html'),resolve(output,'aerial-source-cohorts-gpu.html'));
console.log(JSON.stringify({output,passes:passes.map(({id,code,sha256})=>({id,bytes:code.length,sha256}))}));
