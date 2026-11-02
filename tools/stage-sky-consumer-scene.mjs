import {copyFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
const target=resolve(process.argv[2]??'dist');
const root=resolve(import.meta.dirname,'..');
const files=[['tests/sky-consumer-scene.html','ground/sky-consumer-scene.html'],
  ['rhi/webgpu-glass-transport.js','tests/sky-demand-transport.js'],
  ['rhi/webgpu-frame-targets.js','tests/sky-demand-frame-targets.js'],
  ['rhi/sky-consumer-demand.mjs','rhi/sky-consumer-demand.mjs'],
  ['shaders/webgpu/sky-consumer-demand.mjs','shaders/webgpu/sky-consumer-demand.mjs']];
for(const [source,destination]of files){const path=resolve(target,destination);await mkdir(dirname(path),{recursive:true});await copyFile(resolve(root,source),path);}
const {manifest,ray}=await loadRayTransport('specular');
const graph=manifest.buildSpecularTransportWGSL(ray,{primaryWater:false});
await writeFile(resolve(target,'tests/sky-demand-graph.json'),JSON.stringify({manifest:graph.manifest,
  files:{'specular-solar-lighting.wgsl':graph.files['specular-solar-lighting.wgsl']}}));
console.log('Staged QA-only closure into '+target+'; existing game/index bundles unchanged.');
