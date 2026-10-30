import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createPrimaryGlassDemandClassifierWGSL, createPrimaryGlassDemandFinalizerWGSL } from '../shaders/webgpu/primary-glass-demand.mjs';
const [directory,...extra]=process.argv.slice(2);
if(!directory||extra.length)throw Error('Expected existing served dist directory');
const {ray,builder}=await loadRayTransport('specular');
const sources={classifier:createPrimaryGlassDemandClassifierWGSL(ray.createRayProGBufferCommonWGSL(),builder.functionRange),
 finalizer:createPrimaryGlassDemandFinalizerWGSL()};
const fixture={sources,hashes:Object.fromEntries(Object.entries(sources).map(([name,source])=>[name,createHash('sha256').update(source).digest('hex')])),
 scope:'Actual shared classifier/finalizer and real indirect command execution with controlled GBuffer; NOT renderer admission, game FPS, startup or native parity'};
const target=join(resolve(directory),'tests');await mkdir(target,{recursive:true});
await writeFile(join(target,'primary-glass-demand-fixture.json'),JSON.stringify(fixture,null,2));
await copyFile(new URL('../shaders/webgpu/primary-glass-demand.mjs',import.meta.url),join(target,'primary-glass-demand-owner.mjs'));
await copyFile(new URL('../tests/primary-glass-demand-gpu.html',import.meta.url),join(target,'primary-glass-demand-gpu.html'));
console.log(JSON.stringify({hashes:fixture.hashes,scope:fixture.scope}));
