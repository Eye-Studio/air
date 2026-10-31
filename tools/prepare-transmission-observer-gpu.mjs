import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {createPrimaryTransmissionObservationClassifierWGSL} from '../shaders/webgpu/primary-glass-demand.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const output=resolve(process.argv[2]??resolve(root,'dist/tests'));
mkdirSync(output,{recursive:true});
const context={window:{}};vm.createContext(context);
for(const file of ['wgsl-module-selector.js','ray-pro-gbuffer.js'])
 vm.runInContext(readFileSync(resolve(root,'shaders/webgpu',file),'utf8'),context);
const source=context.window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL();
const classifier=createPrimaryTransmissionObservationClassifierWGSL(source,context.window.EngineWgslModuleSelector.functionRange);
const hash=text=>createHash('sha256').update(text).digest('hex');
writeFileSync(resolve(output,'transmission-observer-fixture.json'),JSON.stringify({source,sourceHash:hash(source),classifierHash:hash(classifier)}));
for(const [from,to]of [
 ['tests/transmission-observer-gpu.html','transmission-observer-gpu.html'],
 ['shaders/webgpu/wgsl-module-selector.js','transmission-observer-selector.js'],
 ['shaders/webgpu/primary-glass-demand.mjs','transmission-observer-source.mjs'],
])copyFileSync(resolve(root,from),resolve(output,to));
const observer=readFileSync(resolve(root,'rhi/transmission-demand-observer.mjs'),'utf8');
writeFileSync(resolve(output,'transmission-observer-rhi.mjs'),observer.replace("'../shaders/webgpu/primary-glass-demand.mjs'","'./transmission-observer-source.mjs'"));
console.log(JSON.stringify({output,sourceHash:hash(source),classifierHash:hash(classifier),observerHash:hash(observer),scope:'Controlled GPU harness staging only; no release bundle or default change'}));
