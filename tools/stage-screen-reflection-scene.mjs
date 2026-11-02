import {copyFile,mkdir,access,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..'),destination=resolve(process.argv[2]||'dist');
await mkdir(resolve(destination,'tests/helpers'),{recursive:true});
await mkdir(resolve(destination,'ground'),{recursive:true});
// Use the already staged accepted game, not the unaccepted candidate app build.
await copyFile(resolve(destination,'ground/index.html'),resolve(destination,'ground/screen-reflection-base.html'));
await copyFile(resolve(root,'tests/screen-reflection-scene.html'),resolve(destination,'ground/screen-reflection-scene.html'));
for(const file of ['capture-compute-sources.mjs','frame-source-variant.mjs','screen-reflection-quality.mjs','screen-scene-candidate.mjs']){
  const source=resolve(root,'tests/helpers',file);
  try{await access(source);}catch{continue;}
  await copyFile(source,resolve(destination,'tests/helpers',file));
}
const base=await readFile(resolve(destination,'ground/screen-reflection-base.html'),'utf8');
console.log(JSON.stringify({destination,app:base.match(/app\.[a-f0-9]+\.js/)?.[0],newServer:false}));
