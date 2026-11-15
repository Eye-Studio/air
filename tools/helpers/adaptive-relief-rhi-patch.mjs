import assert from 'node:assert/strict';
import {preparePackedReliefRequest} from '../../engine/world/packed-relief-preparation.mjs';
import {createRebasedStaticMeshQuery} from '../../engine/render/rebased-static-mesh-query.mjs';
import {bruteStaticMesh} from '../static-mesh-query-gpu.mjs';

/** QA adapter for the actual frame's packed field. Origin is added in F64 only
 * after local preparation; original source/camera snapshot must travel together. */
export function describeAdaptiveReliefRhiPatch(fixture){
  const packet=fixture.scene.relief,u=fixture.frame;
  assert.equal(packet[0],4,'Adaptive RHI requires actual composed-v4 residency');
  const target=fixture.metadata?.target;
  assert.ok(Array.isArray(target)&&target.length===3&&target.every(Number.isFinite),'Actual local camera target required');
  const radial=Array.from(u.slice(4,7),(v,k)=>v-u[56+k]),length=Math.hypot(...radial);
  assert.ok(length>0&&Number.isFinite(length));
  const center=radial.map((v,k)=>u[4+k]-v/length*(u[89]+u[59]));
  const direction=target.map((v,k)=>v-center[k]),radius=Math.hypot(...direction);
  assert.ok(radius>0&&Number.isFinite(radius));
  const lat=Math.asin(direction[1]/radius)*180/Math.PI,lon=Math.atan2(direction[0],direction[2])*180/Math.PI;
  return {generation:1,packet,frame:{cameraPosition:Array.from(u.slice(4,7)),
    bodyCenter:Array.from(u.slice(56,59)),bodyRadius:u[89],cameraHeight:u[59]},
    latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005]};
}

export function buildAdaptiveReliefRhiPatch(fixture){
  const descriptor=describeAdaptiveReliefRhiPatch(fixture),packet=descriptor.packet,u=fixture.frame,target=fixture.metadata.target;
  const {result}=preparePackedReliefRequest(descriptor);
  if(result.status!=='sampled-target-met')throw new Error('Adaptive RHI finite-sample admission: '+result.status+'/'+result.reason,{cause:result});
  assert.equal(result.validation.aboveTarget,0);
  const tile=result.tile,origin=fixture.scene.metadata.origin;
  assert.ok(Array.isArray(origin)&&origin.length===3&&origin.every(Number.isFinite));
  const xyz=a=>({x:a[0],y:a[1],z:a[2]});
  const query=createRebasedStaticMeshQuery({meshes:[{...tile.mesh,materialIndex:0}],...tile.frame,queryOrigin:tile.frame.anchor});
  const forward=Array.from(u.slice(72,75)),n=Math.hypot(...forward);
  assert.ok(n>0&&Number.isFinite(n),'Actual camera basis required');
  const ray=Float32Array.from([...tile.frame.anchor.map((v,k)=>u[4+k]-v),.001,...forward.map(v=>v/n),1e7]);
  const hit=bruteStaticMesh(query.packet,ray);
  assert.ok(hit&&hit.t>0,'Adaptive primary must cover the actual centre view ray');
  const patch={mesh:tile.mesh,frame:{origin:xyz(tile.frame.anchor.map((v,k)=>origin[k]+v)),
    east:xyz(tile.frame.axes[0]),up:xyz(tile.frame.axes[1]),south:xyz(tile.frame.axes[2])}};
  return {patch,uvs:tile.mesh.uvs,metadata:{descriptor:{...descriptor,packet:undefined},
    sourceVersion:packet[0],tile:tile.metadata,validation:result.validation,
    totalSampleCalls:result.totalSampleCalls,renderOrigin:origin.slice(),target:target.slice(),centreRayHitDistance:hit.t,
    scope:'Actual packed-frame adaptive primary; scalar retained for all secondary/world queries. No physics or FPS acceptance.'}};
}
