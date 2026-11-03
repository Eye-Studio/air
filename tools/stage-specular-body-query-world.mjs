import {mkdir,readFile,readdir,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const closure=[
  ['tests/specular-body-query-world.html','index.html'],
  ['tests/helpers/capture-compute-sources.mjs','helpers/capture-compute-sources.mjs'],
  ['tests/helpers/frame-source-variant.mjs','helpers/frame-source-variant.mjs'],
  ['tests/helpers/specular-body-query-world.mjs','helpers/specular-body-query-world.mjs'],
  ['tests/helpers/specular-body-query-transport-switch.mjs','helpers/specular-body-query-transport-switch.mjs'],
  ['shaders/webgpu/specular-body-query-split.mjs','helpers/specular-body-query-split.mjs'],
  ['rhi/webgpu-glass-transport.js','webgpu-glass-transport.js'],
  ['rhi/webgpu-frame-targets.js','webgpu-frame-targets.js'],
];
export async function stageSpecularBodyQueryWorld(target) {
  if(!target||!target.match(/^[A-Za-z]:[\\/]/))throw Error('Explicit absolute staging directory required');
  const directory=resolve(target);
  await mkdir(directory,{recursive:true});
  if((await readdir(directory)).length)throw Error('Staging directory must be empty; no deletion or overwrite');
  const {manifest,ray}=await loadRayTransport('specular');
  const graph=manifest.buildSpecularTransportWGSL(ray,{maxSpheres:32,primaryWater:false,worldGeometry:true,globalRelief:true,cloudTransport:false});
  const metadata={manifest:graph.manifest,originalStages:manifest.getSpecularTransportStages({primaryWater:false}),
    candidateStages:manifest.getSpecularTransportStages({primaryWater:false,specularBodyQuery:true})};
  const inputs={};
  for(const [source,name]of closure) {
    const bytes=await readFile(join(root,source));inputs[source]={bytes:bytes.length,sha256:sha(bytes)};
    const path=join(directory,name);await mkdir(dirname(path),{recursive:true});await copyFile(join(root,source),path);
    if(sha(await readFile(path))!==inputs[source].sha256)throw Error('Staged source changed: '+source);
  }
  await writeFile(join(directory,'manifest.json'),JSON.stringify(metadata));
  const provenance={schema:1,purpose:'loopback actual-game QA only',inputs,manifestSHA256:sha(JSON.stringify(metadata)),
    sourceRoot:root,borrowedGame:'/ground/index.html',productionBundlesChanged:false,
    note:'Runtime captures actual source modules. Metadata supplies unchanged dry384B layout only; captured shader bytes are not replaced by generated fixture modules.'};
  await writeFile(join(directory,'provenance.json'),JSON.stringify(provenance,null,2));
  return provenance;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if(process.argv.length!==3)throw Error('Expected absolute empty staging directory');
  console.log(JSON.stringify(await stageSpecularBodyQueryWorld(process.argv[2])));
}
