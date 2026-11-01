import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

const root=resolve(import.meta.dirname,'..'), target=process.argv[2], mode=process.argv[3];
if(!target||process.argv.length>4||mode!==undefined&&!['--cohort','--joined'].includes(mode))throw Error('Usage: stage-planet-mesh-retention.mjs <new-HTTPS-directory> [--cohort|--joined]');
await mkdir(target);
let workerName;
if(mode==='--joined'){
 const worker=await build({entryPoints:[join(root,'env/browser/planet-mesh-scene-worker.mjs')],bundle:true,format:'esm',platform:'browser',write:false});
 workerName='worker.mjs';await writeFile(join(target,workerName),worker.outputFiles[0].contents);
}
const extra=mode==='--joined'?`export {createBrowserPlanetMeshScene} from './env/browser/planet-mesh-scene-port.mjs';
export {encodeGlobalRelief,decodeGlobalRelief} from './engine/terrain/global-relief.mjs';
export {createInitialReliefPublication} from './engine/terrain/initial-relief-publication.mjs';
export {createReliefCameraResidency} from './engine/terrain/relief-camera-residency.mjs';`:'';
const bundled=await build({stdin:{contents:`export {createPlanetMeshSceneResidency} from './engine/terrain/planet-mesh-scene-residency.mjs';
export {createPlanetMeshRayScene} from './engine/terrain/planet-mesh-ray-scene.mjs';
export {createPlanetMeshAggregateResource} from './rhi/planet-mesh-aggregate-resource.mjs';${extra}`,resolveDir:root},
 define:workerName?{AIR_PLANET_SCENE_WORKER_URL:JSON.stringify('./'+workerName)}:{},
 bundle:true,format:'esm',platform:'browser',write:false,metafile:true});
await writeFile(join(target,'retention.mjs'),bundled.outputFiles[0].contents);
const sources=[];
const hash=data=>createHash('sha256').update(data).digest('hex');
for(const path of Object.keys(bundled.metafile.inputs).filter(path=>path!=='<stdin>')){
 const bytes=await readFile(resolve(root,path));sources.push({path,sha256:hash(bytes)});
}
for(const [from,to] of [['engine/terrain/gpu-packet.js','terrain-packet.js'],['engine/water/gpu-packet.js','water-packet.js'],
 ['rhi/webgpu-scene-buffers.js','scene-buffers.js'],[mode==='--joined'?'tests/planet-relief-joined-gpu.html':mode==='--cohort'?'tests/planet-relief-cohort-gpu.html':'tests/planet-mesh-retention-gpu.html','index.html']]){
 const bytes=await readFile(join(root,from));await writeFile(join(target,to),bytes);sources.push({path:from,sha256:hash(bytes)});
}
const manifest={sources,bundleSHA256:hash(bundled.outputFiles[0].contents),...(workerName?{workerSHA256:hash(await readFile(join(target,workerName)))}:{}),scope:mode==='--joined'
 ? 'Initial/camera publication with actual shared worker and GPU buffers; no transport shaders, image or FPS'
 : mode==='--cohort'
 ? 'Compound source/geometry ownership and three-view GPU-buffer readback; no shaders, image or FPS'
 : 'Changed LOD ownership and actual GPU-buffer header readback; no shaders, image or FPS'};
await writeFile(join(target,'sources.json'),JSON.stringify(manifest,null,2));console.log(JSON.stringify(manifest));
