import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { applyCompleteOpticalDepthGraph } from './candidates/complete-optical-depth-consumer.mjs';

const [sourcePath, distPath, ...extra] = process.argv.slice(2);
if(!sourcePath||!distPath||extra.length)throw Error('Expected clean source root and served dist directory');
const sourceRoot=resolve(sourcePath),target=join(resolve(distPath),'tests');
const baselineRevision='3ff2ca6d2a650325ae7be59ed3deec7581852ff0';
const repository=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8',windowsHide:true}).trim();
const tree=execFileSync('git',['ls-tree','-rz',baselineRevision,'--','shaders/webgpu',
  'engine/water/wave-model.js','rhi/webgpu-pro-pipelines.js','tests/helpers/ray-transport.mjs'],{cwd:repository,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024});
const sourceHashes=[];
const blob=bytes=>createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
for(const entry of tree.split('\0').filter(Boolean)){
 const [meta,path]=entry.split('\t'),hash=meta.split(' ')[2];
 const bytes=await readFile(join(sourceRoot,path));
 const normalized=Buffer.from(bytes.toString('utf8').replace(/\r\n/g,'\n'));
 if(blob(bytes)!==hash&&blob(normalized)!==hash)throw Error('Baseline source drift: '+path);
 sourceHashes.push({path,gitBlob:hash,sha256:createHash('sha256').update(normalized).digest('hex')});
}
const known=new Set(sourceHashes.map(item=>item.path));
if(!known.has('shaders/webgpu/ray-pass-manifest.js'))throw Error('Empty or incomplete baseline tree');
for(const name of await readdir(join(sourceRoot,'shaders/webgpu')))
 if(name.startsWith('ray-')&&name.endsWith('.js')&&!known.has('shaders/webgpu/'+name))throw Error('Extra discovered source: '+name);
const {loadRayTransport}=await import(pathToFileURL(join(sourceRoot,'tests/helpers/ray-transport.mjs')));
const {ray,manifest,builder}=await loadRayTransport('specular');
const {builder:selector}=await loadRayTransport('glass');
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:false,
 globalRelief:true,cloudTransport:false,pruneStageFunctions:true,reliefDirectionalBounds:true};
const baseline=manifest.buildSpecularTransportWGSL(ray,params);
const candidate=applyCompleteOpticalDepthGraph(baseline,builder.functionRange);
const context={window:{EngineRayPassManifest:manifest}};
vm.runInNewContext(await readFile(join(sourceRoot,'rhi/webgpu-pro-pipelines.js'),'utf8'),context);
const contracts=context.window.EngineWebGPUProPipelines.getProResourceContracts();
const candidateLayout=[...contracts.sceneLayout,
 {binding:22,visibility:4,texture:{sampleType:'unfilterable-float',viewDimension:'2d'}},
 {binding:23,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
];
const passes=[['canonical',baseline,contracts.sceneLayout],['complete-optical-depth',candidate,candidateLayout]]
 .map(([id,graph,sceneLayout])=>{
  const code=selector.selectStageModuleSource(graph.files['specular-solar-lighting.wgsl'],'specularMain');
  return {id,code,sha256:createHash('sha256').update(code).digest('hex'),entryPoint:'specularMain',sceneLayout};
 });
await mkdir(target,{recursive:true});
await writeFile(join(target,'complete-od-compile.json'),JSON.stringify({baselineRevision,sourceHashes,params,passes,
 targetLayout:contracts.layouts.specular,
 scope:'Actual current-main clear dry-world SpecularSolar modules/layouts, exact terrain prefix retained; complete physical table consumer has no inline smooth fallback. Sequential compile only, uncontrolled driver cache; NOT image, HDR, game FPS or native parity acceptance.'},null,2));
await copyFile(new URL('../tests/complete-optical-depth-compile.html',import.meta.url),join(target,'complete-optical-depth-compile.html'));
console.log(JSON.stringify({baselineRevision,sourceFilesVerified:sourceHashes.length,passes:passes.map(({id,code,sha256})=>({id,bytes:code.length,sha256}))}));
