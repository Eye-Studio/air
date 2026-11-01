import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { buildParentFineCompileFixture } from './stage-parent-fine-compile.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function buildPlanetMeshExclusiveCompileFixture(root,revision){
  return buildParentFineCompileFixture(root,revision,{assemble:assembleFrozenExclusive});
}
async function assembleFrozenExclusive(root,revision,sourceHashes){
  const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')));
  const {registerPlanetMeshBodyAdapter}=await import(pathToFileURL(join(root,'shaders/webgpu/planet-mesh-body-adapter.mjs')));
  const {ray,manifest,window}=await loadRayTransport('specular');registerPlanetMeshBodyAdapter(window);
  const params={maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:false,globalRelief:true,
    cloudTransport:false,pruneStageFunctions:true,reliefDirectionalBounds:false,
    planetMeshAggregate:true,planetMeshExclusive:true};
  const graph=manifest.buildSpecularTransportWGSL(ray,params),code=graph.files['specular-solar-lighting.wgsl'];
  const reference=manifest.buildSpecularTransportWGSL(ray,{...params,planetMeshExclusive:false}).files['specular-solar-lighting.wgsl'];
  if(!code.includes('fn planetMeshLeafQuery(')||/fn (?:planetMeshCanonicalBody\w*|intersectGlobalRelief\w*)\(/.test(code))throw Error('Exclusive mesh source still contains canonical intersection');
  const context={window:{EngineRayPassManifest:manifest}};
  vm.runInNewContext(await readFile(join(root,'rhi/webgpu-pro-pipelines.js'),'utf8'),context);
  const contracts=context.window.EngineWebGPUProPipelines.getProResourceContracts();
  const layouts=[contracts.sceneLayout,contracts.layouts.specular,
    [{binding:0,visibility:4,buffer:{type:'storage'}},{binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]];
  const flat=layouts.flat(),requiredLimits={maxStorageBuffersPerShaderStage:flat.filter(x=>x.buffer?.type?.includes('storage')).length,
    maxStorageTexturesPerShaderStage:flat.filter(x=>x.storageTexture).length};
  return {revision,sourceHashes,params,layouts,requiredLimits,
    referenceSource:{sha256:sha(reference),bytes:reference.length,compiled:false,
      scope:'Matched source parameters only; not authenticated as the historical525s runtime module'},
    passes:[{id:'exclusive-mesh',code,sha256:sha(code),entryPoint:'specularMain'}],
    scope:'Changed complete production SpecularSolarLighting: mesh-only body query, body masks applied before leaf nearest/any-hit. Real RHI layouts. One pipeline, no repeated525s baseline, no dispatch. Cache uncontrolled; not source quality, game startup/FPS or renderer-bank admission.'};
}
export async function stagePlanetMeshExclusiveCompile(root,revision,directory){
  root=resolve(root);directory=resolve(directory);
  if(root!==resolve(import.meta.dirname,'..'))throw Error('Exclusive compile loader must use its own verified worktree');
  const fixture=await buildPlanetMeshExclusiveCompileFixture(root,revision),bytes=JSON.stringify(fixture);
  await mkdir(directory);await writeFile(join(directory,'exclusive-mesh-compile.json'),bytes,{flag:'wx'});
  const html=(await readFile(new URL('../tests/parent-fine-compile.html',import.meta.url),'utf8'))
    .replaceAll('Parent Fine Production Compile','Exclusive Mesh Production Compile')
    .replace('Compile candidate and reference once','Compile exclusive mesh once')
    .replace('./parent-fine-compile.json','./exclusive-mesh-compile.json')
    .replace('__FIXTURE_SHA256__',sha(bytes));
  await writeFile(join(directory,'exclusive-mesh-compile.html'),html,{flag:'wx'});
  return {revision,fixtureSHA256:sha(bytes),requiredLimits:fixture.requiredLimits,
    passes:fixture.passes.map(({id,code,sha256})=>({id,bytes:code.length,sha256}))};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,revision,directory,...extra]=process.argv.slice(2);
  if(!root||!revision||!directory||extra.length)throw Error('Expected own source-root EXACT-commit NEW-served-directory');
  console.log(JSON.stringify(await stagePlanetMeshExclusiveCompile(root,revision,directory)));
}
