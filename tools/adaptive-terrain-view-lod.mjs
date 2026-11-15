import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {describeAdaptiveReliefRhiPatch} from './helpers/adaptive-relief-rhi-patch.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainProjectedError} from '../engine/world/terrain-projected-error.mjs';
const [directory,output]=process.argv.slice(2),root=resolve(directory);
const metadata=JSON.parse(await readFile(join(root,'fixture.json'))),settings=JSON.parse(await readFile(join(root,'input-settings.json')));
const raw=await readFile(join(root,'global-relief.bin')),packet=new Float32Array(Uint8Array.from(raw).buffer),u=new Float32Array(124),vec=p=>[p.x,p.y,p.z];
u.set(vec(settings.view.camPos),4);u.set(vec(settings.view.bodyCenter),56);u[59]=settings.view.cameraHeight;
u[89]=settings.frame.gravityBodyRadius??metadata.radius;u.set(vec(settings.view.camForward),72);
const descriptor=describeAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet}});
const view={cameraPosition:vec(settings.view.camPos),forward:vec(settings.view.camForward),right:vec(settings.view.camRight),up:vec(settings.view.camUp),
  width:settings.view.width,height:settings.view.height,fov:settings.frame.fov,pixels:.25,minimumMeters:.05,maximumMeters:1};
const result=prepareAdaptivePackedReliefTile({...descriptor,surface:createPackedReliefSurface(packet),triangleErrorLimit:createTerrainProjectedError(view)});
const report={view,result:{...result,tile:result.tile?{metadata:result.tile.metadata}:null},
  scope:'CPU-only sampled local error metric. Not uniform 5cm, continuous projected error, GPU, physics or FPS acceptance.'};
await writeFile(resolve(output),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report));
