import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../../tests/helpers/rocket-evidence-cas.mjs';
import {createPackedReliefSurface} from '../../engine/world/packed-relief-surface.mjs';
import {prepareAdaptivePackedReliefTile} from '../../engine/world/packed-relief-tile-adaptive.mjs';
import {createRebasedStaticMeshQuery} from '../../engine/render/rebased-static-mesh-query.mjs';

/** Fixed retained v4 local geometry fixture, not planetary coverage. */
export function buildAdaptiveReliefQueryFixture(){
  const root=n=>new URL('../../docs/evidence/'+n+'/',import.meta.url);
  const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]),p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
  const raw=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
  const packet=new Float32Array(Uint8Array.from(raw).buffer),f=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0],d=packet[15];
  const lat=Math.atan2(packet[d+24],packet[d+25])*180/Math.PI,lon=Math.atan2(packet[d+16],packet[d+18])*180/Math.PI;
  const result=prepareAdaptivePackedReliefTile({surface:createPackedReliefSurface(packet),frame:f,latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005]});
  assert.equal(result.status,'sampled-target-met');assert.equal(result.validation.aboveTarget,0);
  const tile=result.tile,{anchor,axes}=tile.frame;
  const prepared=createRebasedStaticMeshQuery({meshes:[{...tile.mesh,materialIndex:0}],anchor,axes,queryOrigin:anchor});
  const rays=[],authoredDistances=[],up=axes[1];
  for(let i=0;i<64;i++){
    const t=prepared.packet.triangleOffset+((i*251+17)%prepared.packet.triCount)*16;
    const position=[0,1,2].map(k=>(prepared.packet.data[t+k]+prepared.packet.data[t+3+k]+prepared.packet.data[t+6+k])/3);
    rays.push([...position.map((v,k)=>v+20*up[k]),.001,...up.map(v=>-v),40]);authoredDistances.push(20);
  }
  rays.push([...axes[0].map((v,k)=>v*4096+up[k]*100),.001,...up.map(v=>-v),1000]);authoredDistances.push(-1);
  rays.push([...rays[0].slice(0,4),...up,40]);authoredDistances.push(-1);
  rays.push([...rays[0].slice(0,7),10]);authoredDistances.push(-1);
  rays.push([0,0,0,.001,0,0,0,40]);authoredDistances.push(null);
  return {packet:prepared.packet,renderMeshes:prepared.meshes,rays,authoredDistances,cpuPreparation:result,metadata:{
    sourceVersion:4,sourceSHA256:createHash('sha256').update(raw).digest('hex'),
    sourceArchives:{composed:e.manifest.sha256,field:p.manifest.sha256},frame:prepared.frame,
    tile:tile.metadata,lod:{...result,tile:undefined},maxObservedComponentRoundingMeters:prepared.maxObservedComponentRoundingMeters,
    scope:'Real packed-v4 adaptive local triangles; same initial render/query F32 snapshot. Not scalar GPU equivalence, full planet clear, image, physics, native or FPS acceptance.'}};
}
