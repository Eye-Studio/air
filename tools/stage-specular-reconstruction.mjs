import {mkdir,copyFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {buildSpecularReconstructionFixture} from './specular-reconstruction-fixture.mjs';

const destination=resolve(process.argv[2]||'dist/tests');
await mkdir(destination,{recursive:true});
for(const relative of ['../rhi/specular-reconstruction-pass.mjs','../shaders/webgpu/specular-reconstruction.mjs']){
  const target=resolve(destination,relative);
  await mkdir(resolve(target,'..'),{recursive:true});
  await copyFile(new URL(relative,import.meta.url),target);
}
const fixture=await buildSpecularReconstructionFixture();
fixture.sourceSHA256=createHash('sha256').update(fixture.code).digest('hex');
await writeFile(resolve(destination,'specular-reconstruction-fixture.json'),JSON.stringify(fixture));
await copyFile(new URL('../tests/specular-reconstruction-gpu.html',import.meta.url),
  resolve(destination,'specular-reconstruction-gpu.html'));
await copyFile(new URL('./specular-reconstruction-coverage.mjs',import.meta.url),
  resolve(destination,'specular-reconstruction-coverage.mjs'));
console.log(JSON.stringify({destination,cases:fixture.cases.length,sourceSHA256:fixture.sourceSHA256}));
