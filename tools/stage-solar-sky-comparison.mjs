import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function stageSolarSkyComparison(candidateDist,servedRoot,{reliefObserver=false}={}){
  const source=resolve(candidateDist),destination=resolve(servedRoot);
  if(source===destination)throw Error('QA staging must not overwrite its source distribution');
  const info=JSON.parse(await readFile(join(source,'build-info.json'),'utf8'));
  if(!/^[0-9a-f]{40}$/.test(info.revision)||info.dirty!==false)throw Error('Clean source checkpoint required for runtime QA');
  let html=await readFile(join(source,'ground/index.html'),'utf8');
  if(!html.includes('<base href="/"'))throw Error('Built game root base required');
  const names=[...new Set([...html.matchAll(/(?:src|href)="((?:app|character|styles)\.[0-9a-f]{10}\.(?:js|css))"/g)].map(m=>m[1]))];
  if(names.length!==3||!['app.','character.','styles.'].every(prefix=>names.some(n=>n.startsWith(prefix))))throw Error('Expected coherent game bundles');
  const files=[];await mkdir(destination,{recursive:true});await mkdir(join(destination,'ground'),{recursive:true});
  for(const name of names){
    const bytes=await readFile(join(source,name)),sha256=hash(bytes);
    if(!name.includes('.'+sha256.slice(0,10)+'.'))throw Error('Bundle filename/content mismatch');
    let previous=null;try{previous=await readFile(join(destination,name));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(previous&&hash(previous)!==sha256)throw Error('Refuse to replace a different existing bundle');
    if(!previous)await writeFile(join(destination,name),bytes);
    files.push({name,sha256,bytes:bytes.length});
  }
  let observer=null;
  if(reliefObserver){
    const bytes=await readFile(new URL('./qa/relief-cohorts-observer.js',import.meta.url));
    const sha256=hash(bytes),name='relief-cohorts-observer.'+sha256.slice(0,10)+'.js';
    const firstScript=html.search(/<script\b/i);
    if(firstScript<0)throw Error('App script required for observer staging');
    html=html.slice(0,firstScript)+'<script src="'+name+'"></script>\n'+html.slice(firstScript);
    await writeFile(join(destination,name),bytes);
    observer={name,sha256,bytes:bytes.length};
  }
  const route='ground/solar-sky-runtime.html';await writeFile(join(destination,route),html);
  const receipt={revision:info.revision,dirty:false,route,htmlSha256:hash(html),files,observer,
    scope:'Private loopback QA document and unique bundles only. Ordinary root/ground documents, build-info and assets unchanged.'};
  await writeFile(join(destination,'ground/solar-sky-stage.json'),JSON.stringify(receipt,null,2));
  return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [candidate,served,flag]=process.argv.slice(2);if(!candidate||!served||flag&&flag!=='--relief-observer')throw Error('Expected candidate dist and existing served dist [--relief-observer]');
  console.log(JSON.stringify(await stageSolarSkyComparison(candidate,served,{reliefObserver:flag==='--relief-observer'}),null,2));
}
