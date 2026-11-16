import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {decodeTerrainMeshes} from '../terrain-mesh-capture.mjs';
import {restoreConformingTerrainGeometry} from '../restore-conforming-terrain-geometry.mjs';
import {createRebasedStaticMeshQuery} from '../../engine/render/rebased-static-mesh-query.mjs';

/** Saved geometry only; the camera stresses the previously widest seam.
 * Geometry upload axes and QA camera axes are intentionally separate.
 */
export function buildConformingReliefQueryFixture(){
  const root=new URL('../../docs/evidence/pooled-terrain-seams-20261116/',import.meta.url);
  const repair=new URL('../../docs/evidence/conforming-terrain-centroid-repair-20261116.json',import.meta.url);
  const {conforming,report}=restoreConformingTerrainGeometry(fileURLToPath(root),fileURLToPath(repair));
  const captured=decodeTerrainMeshes(readFileSync(new URL('terrain-meshes.bin',root)),
    JSON.parse(readFileSync(new URL('terrain-meshes.json',root))));
  const tile=captured.tiles.find(t=>t.index===8).tile;
  let sourceVertex=-1;
  for(let i=0;i<tile.parameterCoordinates.length/2;i++){
    if(tile.parameterCoordinates[i*2]===.9375&&tile.parameterCoordinates[i*2+1]===0){sourceVertex=i;break;}
  }
  assert.ok(sourceVertex>=0,'Retained worst-seam source knot required');
  let vertex=-1;
  for(let i=0;i<conforming.ownerTileIndices.length;i++){
    if(conforming.ownerTileIndices[i]===8&&conforming.ownerVertexIndices[i]===sourceVertex){vertex=i;break;}
  }
  assert.ok(vertex>=0,'Canonical shared knot owner required');
  const queryOrigin=conforming.frame.anchor.map((v,k)=>v+conforming.mesh.positions[vertex*3+k]);
  const prepared=createRebasedStaticMeshQuery({meshes:[{...conforming.mesh,materialIndex:0}],
    anchor:conforming.frame.anchor,axes:conforming.frame.axes,queryOrigin});
  return {packet:prepared.packet,renderMeshes:prepared.meshes,
    cameraFrame:{axes:tile.frame.axes.map(a=>a.slice())},metadata:{
      sourceVersion:4,frame:prepared.frame,cameraAxes:tile.frame.axes.map(a=>a.slice()),restoration:report,
      queryTarget:{tile:8,sourceVertex,canonicalVertex:vertex,parameter:[.9375,0],formerNeighborPair:[4,8]},
      maxObservedComponentRoundingMeters:prepared.maxObservedComponentRoundingMeters,
      scope:'Saved conforming mesh upload near former seam; not canonical field roots, current view admission or FPS'}};
}
