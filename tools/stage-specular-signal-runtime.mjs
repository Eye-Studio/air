import {readFile,copyFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createSpecularNativeExport} from '../shaders/webgpu/specular-signal-export.mjs';
import {createSpecularSignalCompose} from '../shaders/webgpu/specular-signal-compose.mjs';
import {createSpecularReconstructionWGSL} from '../shaders/webgpu/specular-reconstruction.mjs';
const root=resolve(import.meta.dirname,'..'),destination=resolve(process.argv[2]||'dist');
const html=await readFile(resolve(root,'dist/ground/index.html'),'utf8');
await mkdir(resolve(destination,'ground'),{recursive:true});
await mkdir(resolve(destination,'shaders/webgpu'),{recursive:true});
await mkdir(resolve(destination,'rhi'),{recursive:true});
for(const file of new Set([...html.matchAll(/(?:src|href)="((?:app|character|styles)\.[a-f\d]+\.(?:js|css))"/g)].map(m=>m[1])))
  if(resolve(root,'dist',file)!==resolve(destination,file))await copyFile(resolve(root,'dist',file),resolve(destination,file));
await copyFile(resolve(root,'dist/ground/index.html'),resolve(destination,'ground/specular-signal-base.html'));
await copyFile(resolve(root,'tests/specular-signal-runtime.html'),resolve(destination,'ground/specular-signal-runtime.html'));
await copyFile(resolve(root,'shaders/webgpu/specular-signal-export.mjs'),resolve(destination,'shaders/webgpu/specular-signal-export.mjs'));
for(const path of ['rhi/specular-reconstruction-pass.mjs','shaders/webgpu/specular-reconstruction.mjs','shaders/webgpu/specular-signal-compose.mjs'])
  await copyFile(resolve(root,path),resolve(destination,path));
for(const path of ['rhi/specular-budget-owner.mjs','shaders/webgpu/specular-ray-budget.mjs','shaders/webgpu/specular-budget-admission.mjs',
  'rhi/specular-source-candidate.mjs','shaders/webgpu/point-sample-fusion.mjs'])
  await copyFile(resolve(root,path),resolve(destination,path));
await mkdir(resolve(destination,'tests'),{recursive:true});
await mkdir(resolve(destination,'tests/helpers'),{recursive:true});
for(const file of ['frame-target-tap.mjs','point-fusion-reentry.mjs'])
  await copyFile(resolve(root,'tests/helpers',file),resolve(destination,'tests/helpers',file));
await copyFile(resolve(root,'rhi/webgpu.js'),resolve(destination,'tests/point-fusion-webgpu.js'));
await copyFile(resolve(root,'rhi.js'),resolve(destination,'tests/point-fusion-rhi.js'));
await copyFile(resolve(root,'tests/helpers/capture-compute-sources.mjs'),resolve(destination,'tests/capture-compute-sources.mjs'));
const {manifest,ray}=await loadRayTransport('specular');
const native=createSpecularNativeExport(manifest.buildSpecularTransportWGSL(ray,{primaryWater:false,maxSpheres:32}).manifest);
const cases=[{name:'native-export',code:native.code,entryPoint:native.abi.entryPoint},
  ...[false,true].map(reference=>{const c=createSpecularSignalCompose({primaryWater:false,validationReference:reference});
    return{name:'compose-'+reference,code:c.code,entryPoint:c.abi.entryPoint};}),
  {name:'reconstruction',code:createSpecularReconstructionWGSL(),entryPoint:'reconstructSpecular'},
  {name:'invalid-creation-NaN',code:await readFile(resolve(root,'docs/evidence/specular-reconstruction-2026-11-02/native-export-runtime.wgsl'),'utf8'),expectCreationError:true}];
await writeFile(resolve(destination,'tests/specular-bridge-compile.json'),JSON.stringify({cases}));
await copyFile(resolve(root,'tests/specular-bridge-compile-gpu.html'),resolve(destination,'tests/specular-bridge-compile-gpu.html'));
console.log(JSON.stringify({destination,staged:true,sceneShadersUnchanged:true}));
