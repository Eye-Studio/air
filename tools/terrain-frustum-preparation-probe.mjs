import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {describeAdaptiveReliefRhiPatch} from './helpers/adaptive-relief-rhi-patch.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainFrustumError} from '../engine/world/terrain-frustum-error.mjs';

export function prepareFrustumProbe(){
  const zip=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
  const hash=createHash('sha256').update(zip).digest('hex');assert.equal(hash,'b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5');
  const files=unzipSync(zip),json=n=>JSON.parse(Buffer.from(files['probe/'+n]));
  const metadata=json('fixture.json'),settings=json('input-settings.json'),v=settings.view,xyz=p=>[p.x,p.y,p.z],u=new Float32Array(124);
  u.set(xyz(v.camPos),4);u.set(xyz(v.bodyCenter),56);u[59]=v.cameraHeight;u[89]=settings.frame.gravityBodyRadius??metadata.radius;
  const packet=new Float32Array(Uint8Array.from(files['probe/global-relief.bin']).buffer);
  const descriptor=describeAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet}}),surface=createPackedReliefSurface(packet);
  let hits=0;const cache=new Map();
  const baseline=prepareAdaptivePackedReliefTile({...descriptor,surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition(p,frame){
    const key=p.map(v=>Object.is(v,-0)?'-0':String(v)).join(',');
    if(cache.has(key)){hits++;return cache.get(key);}const value=surface.samplePosition(p,frame);cache.set(key,value);return value;
  }}});
  const policy=createTerrainFrustumError({cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),
    width:v.width,height:v.height,fov:settings.frame.fov,minimumMeters:.05,maximumMeters:1});
  const result=prepareAdaptivePackedReliefTile({...descriptor,surface,triangleErrorLimit:policy});
  const report={archiveSHA256:hash,baseline:{status:baseline.status,reason:baseline.reason,queries:baseline.totalSampleCalls,exactCacheHits:hits,actualSourceCalls:cache.size},
    candidate:{...result,tile:result.tile?{metadata:result.tile.metadata,frame:result.tile.frame}:null},
    policyKey:policy.viewKey,ordinaryAccepted:false,scope:'CPU sampled frustum policy only, not continuous, GPU, first-root, physics or FPS acceptance.'};
  return {report,result,policy,descriptor};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assert.ok(process.argv[2]);const {report}=prepareFrustumProbe();
  writeFileSync(process.argv[2],JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));
}
