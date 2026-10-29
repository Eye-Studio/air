import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const { ray, builder, manifest } = await loadRayTransport('glass');
const baseline=JSON.parse(await readFile(new URL('../tests/fixtures/scene-body-query-baseline.json',import.meta.url),'utf8'));
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:false,globalRelief:true,cloudTransport:false};
const current=manifest.buildGlassTransportWGSL(ray,params);
const saved={scene:ray.createRaySceneWGSL,shading:ray.createRayShadingWGSL};
let previous;
try{
  ray.createRaySceneWGSL=()=>baseline.scene;
  ray.createRayShadingWGSL=()=>baseline.shading;
  previous=manifest.buildGlassTransportWGSL(ray,params);
}finally{
  ray.createRaySceneWGSL=saved.scene;ray.createRayShadingWGSL=saved.shading;
}
if(previous.manifest.bytesPerPixel!==current.manifest.bytesPerPixel)throw Error('Unexpected transport stride change');
const context={window:{EngineRayPassManifest:manifest}};
vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),context);
const contracts=context.window.EngineWebGPUProPipelines.getProResourceContracts();
const passes=[['canonical',previous],['body-query-result',current]].map(([id,graph])=>{
  const code=builder.selectStageModuleSource(graph.files['glass-prepare.wgsl'],'glassMain');
  return{id,code,entryPoint:'glassMain',sha256:createHash('sha256').update(code).digest('hex'),sceneLayout:contracts.sceneLayout};
});
await mkdir('dist/tests',{recursive:true});
await writeFile('dist/tests/scene-body-query-compile.json',JSON.stringify({params,passes,targetLayout:contracts.layouts.glass,
  baseline:baseline.revision,bytesPerPixel:current.manifest.bytesPerPixel,
  scope:'Actual matched full-relief dry GlassPrepare modules with raw body-query result reuse. Same layouts/record stride. Driver cache uncontrolled. Compilation only, NOT whole-game image, startup or FPS acceptance.'}));
await copyFile('tests/scene-body-compile-gpu.html','dist/tests/scene-body-compile-gpu.html');
console.log(JSON.stringify({passes:passes.map(({id,code,sha256})=>({id,bytes:code.length,sha256})),bytesPerPixel:current.manifest.bytesPerPixel}));
