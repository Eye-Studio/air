import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

/** Copy only a built candidate's four hashed entry assets into an existing
 * server's private QA directory. Shared /assets remain the normal data source;
 * never replace ordinary root HTML or start another server/browser process.
 */
export async function stagePlanetMeshLiveQA(dist, target){
  dist=resolve(dist);target=resolve(target);
  if(dist===target||!target.replaceAll('\\','/').includes('/dist/tests/'))throw Error('Private dist/tests destination required');
  const names=(await readdir(dist)).filter(name=>/^(app|character|styles|planet-mesh-worker)\.[a-f0-9]+\.(js|css|mjs)$/.test(name));
  if(names.length!==4||new Set(names.map(name=>name.split('.')[0])).size!==4)throw Error('Complete unique built mesh QA assets required');
  let html=await readFile(resolve(dist,'ground/index.html'),'utf8');
  const prefix='/tests/'+basename(target)+'/',assets=[];
  await mkdir(target,{recursive:true});
  for(const name of names){
    const bytes=await readFile(resolve(dist,name));
    const sha256=createHash('sha256').update(bytes).digest('hex');
    if(!sha256.startsWith(name.split('.')[1]))throw Error('Built asset digest mismatch: '+name);
    await copyFile(resolve(dist,name),resolve(target,name));
    html=html.replaceAll(name,prefix+name);assets.push({name,sha256,bytes:bytes.length});
  }
  await writeFile(resolve(target,'index.html'),html);
  const report={schema:1,scope:'Private built ordinary game with explicit live-mesh opt-in; not runtime acceptance',assets};
  await writeFile(resolve(target,'stage.json'),JSON.stringify(report,null,2));
  return report;
}
export async function stagePlanetMeshSourceQA(root,dist,target){
  root=resolve(root);dist=resolve(dist);target=resolve(target);
  const prefix='/tests/'+basename(target)+'/';
  const names=(await readdir(dist)).filter(name=>/^(app|character|styles|planet-mesh-worker)\.[a-f0-9]+\.(js|css|mjs)$/.test(name));
  let baseline;
  if(names.length===3&&['app','character','styles'].every(kind=>names.some(name=>name.startsWith(kind+'.')))){
    // Older accepted builds predate the worker. Source QA supplies its real
    // freshly bundled worker below; never invent a built worker receipt.
    if(dist===target||!target.replaceAll('\\','/').includes('/dist/tests/'))throw Error('Private dist/tests destination required');
    await mkdir(target,{recursive:true});
    let html=await readFile(resolve(dist,'ground/index.html'),'utf8');
    const assets=[];
    for(const name of names){
      const bytes=await readFile(resolve(dist,name)),sha256=createHash('sha256').update(bytes).digest('hex');
      if(!sha256.startsWith(name.split('.')[1]))throw Error('Built asset digest mismatch: '+name);
      await copyFile(resolve(dist,name),resolve(target,name));html=html.replaceAll(name,prefix+name);
      assets.push({name,sha256,bytes:bytes.length});
    }
    await writeFile(resolve(target,'index.html'),html);baseline={assets};
  }else baseline=await stagePlanetMeshLiveQA(dist,target);
  const index=await readFile(resolve(root,'index.html'),'utf8');
  const classic=[...index.matchAll(/<script(?![^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/g)].map(m=>m[1].split('?')[0]);
  const modules=[...index.matchAll(/<script[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/g)].map(m=>m[1].split('?')[0]);
  if(!classic.length||modules.length!==1)throw Error('Source QA entry topology');
  const parts=[];
  for(const name of classic)parts.push(';\n'+(await readFile(resolve(root,name),'utf8')).replaceAll("import('../../pkg/physics_wasm.js')","import('/pkg/physics_wasm.js')").replaceAll('import("../../pkg/physics_wasm.js")','import("/pkg/physics_wasm.js")'));
  const bundle=async(entry,define={})=>(await esbuild.build({absWorkingDir:root,entryPoints:[entry],define,bundle:true,write:false,
    format:'esm',platform:'browser',target:['es2020'],minify:true,legalComments:'none'})).outputFiles[0].text;
  const worker=await bundle('env/browser/planet-mesh-scene-worker.mjs');
  const digest=text=>createHash('sha256').update(text).digest('hex');
  const workerName='planet-mesh-worker.'+digest(worker).slice(0,10)+'.mjs';
  const module=await bundle(modules[0],{AIR_PLANET_SCENE_WORKER_URL:JSON.stringify('./'+workerName)});
  const app=(await esbuild.transform(parts.join('\n'),{loader:'js',format:'iife',target:['es2020'],minify:true,legalComments:'none'})).code;
  const outputs=[{kind:'app',text:app,ext:'js'},{kind:'character',text:module,ext:'js'},{kind:'planet-mesh-worker',text:worker,ext:'mjs'}];
  let html=await readFile(resolve(target,'index.html'),'utf8');
  for(const out of outputs){
    const sha256=digest(out.text),name=out.kind+'.'+sha256.slice(0,10)+'.'+out.ext;
    await writeFile(resolve(target,name),out.text);
    const old=baseline.assets.find(asset=>asset.name.startsWith(out.kind+'.'));
    if(old)html=html.replaceAll(prefix+old.name,prefix+name);
    out.name=name;out.sha256=sha256;delete out.text;
  }
  await writeFile(resolve(target,'index.html'),html);
  const report={schema:1,scope:'Private current-source minified QA; NOT obfuscated production build or public acceptance',assets:outputs};
  await writeFile(resolve(target,'source-stage.json'),JSON.stringify(report,null,2));return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [dist,target,mode]=process.argv.slice(2);if(!dist||!target||mode&&mode!=='--source')throw Error('Usage: stage-planet-mesh-live-qa.mjs <built-dist> <existing-server-dist/tests/name> [--source]');
  console.log(JSON.stringify(mode?await stagePlanetMeshSourceQA(resolve(import.meta.dirname,'..'),dist,target):await stagePlanetMeshLiveQA(dist,target)));
}
