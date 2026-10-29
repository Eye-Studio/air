import {writeFile,mkdir,readFile,copyFile} from 'node:fs/promises';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {scalarTerrainQueries} from './candidates/terrain-distance.mjs';
import {buildTerrainDistanceFixture} from './terrain-distance-fixture.mjs';

await mkdir('dist/tests',{recursive:true});
const fixture=buildTerrainDistanceFixture();
await writeFile('dist/tests/terrain-distance-fixture.json',JSON.stringify(fixture));
await copyFile('tests/terrain-distance-gpu.html','dist/tests/terrain-distance-gpu.html');
const {ray,builder,manifest}=await loadRayTransport('glass');
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:false,globalRelief:true,cloudTransport:false};
const original=ray.createRayIntersectionsWGSL;
const base=manifest.buildGlassTransportWGSL(ray,params);
let next;
try{
  ray.createRayIntersectionsWGSL=(options)=>scalarTerrainQueries(original(options));
  next=manifest.buildGlassTransportWGSL(ray,params);
}finally{ray.createRayIntersectionsWGSL=original;}
const context={window:{EngineRayPassManifest:manifest}};
vm.runInNewContext(await readFile('rhi/webgpu-pro-pipelines.js','utf8'),context);
const contracts=context.window.EngineWebGPUProPipelines.getProResourceContracts();
const passes=[['canonical-terrain',base],['scalar-terrain',next]].map(([id,graph])=>{
  const code=builder.selectStageModuleSource(graph.files['glass-solar-lighting.wgsl'],'glassMain');
  return{id,code,entryPoint:'glassMain',sceneLayout:contracts.sceneLayout,
    sha256:createHash('sha256').update(code).digest('hex')};
});
await writeFile('dist/tests/terrain-distance-compile.json',JSON.stringify({params,passes,
  targetLayout:contracts.layouts.glass,bytesPerPixel:base.manifest.bytesPerPixel,
  scope:'Actual matched full-relief dry GlassSolarLighting modules. Isolated scalar local-terrain candidate, same resources/math. Cache uncontrolled; compile only, NOT frame-time acceptance.'}));
await copyFile('tests/terrain-distance-compile-gpu.html','dist/tests/terrain-distance-compile-gpu.html');
console.log(JSON.stringify({cases:fixture.cases.length,scenarios:fixture.scenarios.length,
  passes:passes.map(({id,code,sha256})=>({id,bytes:code.length,sha256}))}));
