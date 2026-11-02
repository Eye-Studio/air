import {readFile,copyFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..'),destination=resolve(process.argv[2]||'dist');
const html=await readFile(resolve(root,'dist/ground/index.html'),'utf8');
await mkdir(resolve(destination,'ground'),{recursive:true});
await mkdir(resolve(destination,'shaders/webgpu'),{recursive:true});
for(const file of new Set([...html.matchAll(/(?:src|href)="((?:app|character|styles)\.[a-f\d]+\.(?:js|css))"/g)].map(m=>m[1])))
  if(resolve(root,'dist',file)!==resolve(destination,file))await copyFile(resolve(root,'dist',file),resolve(destination,file));
await copyFile(resolve(root,'dist/ground/index.html'),resolve(destination,'ground/specular-signal-base.html'));
await copyFile(resolve(root,'tests/specular-signal-runtime.html'),resolve(destination,'ground/specular-signal-runtime.html'));
await copyFile(resolve(root,'shaders/webgpu/specular-signal-export.mjs'),resolve(destination,'shaders/webgpu/specular-signal-export.mjs'));
console.log(JSON.stringify({destination,staged:true,sceneShadersUnchanged:true}));
