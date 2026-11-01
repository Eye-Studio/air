import {readFile,writeFile,mkdir,readdir,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join,dirname,basename,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function buildParentFineCompileFixture(sourcePath,revision,{assemble=assembleFrozenParentFine}={}){
  if(typeof assemble!=='function')throw TypeError('Frozen production shader assembler required');
  const root=resolve(sourcePath);
  if(!/^[0-9a-f]{40}$/.test(revision))throw TypeError('Exact source commit required');
  const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024});
  if(git(['rev-parse',revision+'^{commit}']).trim()!==revision)throw Error('Source commit mismatch');
  const tree=git(['ls-tree','-rz',revision,'--','shaders/webgpu','engine/water/wave-model.js',
    'rhi/webgpu-pro-pipelines.js','tests/helpers/ray-transport.mjs']);
  const sourceHashes=[],snapshot=new Map();
  for(const entry of tree.split('\0').filter(Boolean)){
    const [meta,path]=entry.split('\t'),gitBlob=meta.split(' ')[2],raw=await readFile(join(root,path));
    const normalized=Buffer.from(raw.toString('utf8').replace(/\r\n/g,'\n'));
    const blob=b=>createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
    if(blob(raw)!==gitBlob&&blob(normalized)!==gitBlob)throw Error('Frozen source drift '+path);
    sourceHashes.push({path,gitBlob,sha256:sha(normalized)});
    snapshot.set(path,normalized);
  }
  const known=new Set(sourceHashes.map(x=>x.path));
  for(const required of ['shaders/webgpu/ray-pass-manifest.js','shaders/webgpu/overview-relief-source.mjs',
    'rhi/webgpu-pro-pipelines.js','tests/helpers/ray-transport.mjs','engine/water/wave-model.js'])
    if(!known.has(required))throw Error('Missing frozen source '+required);
  for(const name of await readdir(join(root,'shaders/webgpu')))
    if(name.startsWith('ray-')&&name.endsWith('.js')&&!known.has('shaders/webgpu/'+name))throw Error('Extra discovered shader '+name);
  // Import only verified owned bytes, never re-read a concurrently edited tree
  // or reuse its already-cached ESM registrations from another checkpoint.
  const frozen=await mkdtemp(join(tmpdir(),'air-parent-fine-compile-'));
  try{
    for(const [path,bytes]of snapshot){
      const destination=join(frozen,path);await mkdir(dirname(destination),{recursive:true});
      await writeFile(destination,bytes,{flag:'wx'});
    }
    return await assemble(frozen,revision,sourceHashes);
  }finally{
    const target=resolve(frozen),parent=resolve(tmpdir());
    if(!target.startsWith(parent+sep)||!basename(target).startsWith('air-parent-fine-compile-'))throw Error('Unsafe snapshot cleanup path');
    await rm(target,{recursive:true,force:true});
  }
}
async function assembleFrozenParentFine(root,revision,sourceHashes){
  const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')));
  const {specializeParentFineReliefSource}=await import(pathToFileURL(join(root,'shaders/webgpu/overview-relief-source.mjs')));
  const {ray,manifest}=await loadRayTransport('specular');
  const context={window:{EngineRayPassManifest:manifest}};
  vm.runInNewContext(await readFile(join(root,'shaders/webgpu/wgsl-module-selector.js'),'utf8'),context);
  vm.runInNewContext(await readFile(join(root,'rhi/webgpu-pro-pipelines.js'),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector,contracts=context.window.EngineWebGPUProPipelines.getProResourceContracts();
  const params={maxSpheres:32,worldGeometry:true,primaryWater:false,lineLighting:false,globalRelief:true,
    cloudTransport:false,pruneStageFunctions:true,reliefDirectionalBounds:true};
  const graph=manifest.buildSpecularTransportWGSL(ray,params),reference=graph.files['specular-solar-lighting.wgsl'];
  const candidate=selector.selectStageModuleSource(specializeParentFineReliefSource(reference,selector.functionRange),'specularMain');
  const layouts=[contracts.sceneLayout,contracts.layouts.specular,
    [{binding:0,visibility:4,buffer:{type:'storage'}},{binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]];
  const flat=layouts.flat(),requiredLimits={maxStorageBuffersPerShaderStage:flat.filter(x=>x.buffer?.type?.includes('storage')).length,
    maxStorageTexturesPerShaderStage:flat.filter(x=>x.storageTexture).length};
  const passes=[['candidate',candidate],['reference',reference]].map(([id,code])=>({id,code,sha256:sha(code),entryPoint:'specularMain'}));
  return {revision,sourceHashes,params,layouts,requiredLimits,passes,
    scope:'Complete production SpecularSolarLighting with actual explicit RHI layouts; exact parent-v1 plus one fine window specialization. Pipeline creation only, no dispatch. Cache/order uncontrolled; not cold startup, image, FPS, native/default/public admission.'};
}
export async function stageParentFineCompile(source,revision,directory){
  const data=await buildParentFineCompileFixture(source,revision),target=resolve(directory);
  await mkdir(target);
  const bytes=JSON.stringify(data);
  await writeFile(join(target,'parent-fine-compile.json'),bytes,{flag:'wx'});
  const expected=sha(bytes);
  const html=(await readFile(new URL('../tests/parent-fine-compile.html',import.meta.url),'utf8')).replace('__FIXTURE_SHA256__',expected);
  await writeFile(join(target,'parent-fine-compile.html'),html,{flag:'wx'});
  return {revision:data.revision,sourceFiles:data.sourceHashes.length,fixtureSHA256:sha(bytes),requiredLimits:data.requiredLimits,
    passes:data.passes.map(({id,code,sha256})=>({id,bytes:code.length,sha256}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [source,revision,directory,...extra]=process.argv.slice(2);
  if(!source||!revision||!directory||extra.length)throw Error('Expected source-root EXACT-commit NEW-served-directory');
  console.log(JSON.stringify(await stageParentFineCompile(source,revision,directory)));
}
