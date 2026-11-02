import {copyFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
const root=resolve(import.meta.dirname,'..'),target=resolve(process.argv[2]??'dist');
for(const [source,destination]of [
  ['tests/specular-depth-scene.html','ground/specular-depth-scene.html'],
  ['tests/helpers/capture-compute-sources.mjs','tests/helpers/capture-compute-sources.mjs'],
  ['tests/helpers/frame-source-variant.mjs','tests/helpers/frame-source-variant.mjs'],
]){const out=resolve(target,destination);await mkdir(dirname(out),{recursive:true});await copyFile(resolve(root,source),out);}
console.log('Staged depth QA only; no game bundle/index replaced.');
