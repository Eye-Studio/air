import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {decodeTerrainMeshes} from './terrain-mesh-capture.mjs';
import {conformTerrainBoundaries} from '../engine/world/conforming-terrain-boundary.mjs';

export function probeConformingTerrainBoundary(){
  const root=new URL('../docs/evidence/pooled-terrain-seams-20261116/',import.meta.url);
  const bytes=readFileSync(new URL('terrain-meshes.bin',root));
  const manifestBytes=readFileSync(new URL('terrain-meshes.json',root));
  const manifest=JSON.parse(manifestBytes),input=decodeTerrainMeshes(bytes,manifest);
  const output=conformTerrainBoundaries({tiles:input.tiles,extents:input.report.rows});
  const edges=new Map();
  for(let triangle=0;triangle<output.mesh.indices.length/3;triangle++){
    const ids=output.mesh.indices.subarray(triangle*3,triangle*3+3);
    for(let j=0;j<3;j++){
      const a=ids[j],b=ids[(j+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);
      const list=edges.get(key)??[];list.push({a,b,tile:output.inputTileIndices[triangle]});edges.set(key,list);
    }
  }
  let sharedEdges=0,interiorEdges=0,outerEdges=0;
  for(const list of edges.values()){
    if(list.length===1){outerEdges++;continue;}
    if(list.length!==2||list[0].a!==list[1].b||list[0].b!==list[1].a)
      throw Error('Independent output incidence check failed');
    interiorEdges++;if(list[0].tile!==list[1].tile)sharedEdges++;
  }
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={...output.metadata,sourceCaptureSHA256:sha(bytes),sourceManifestSHA256:sha(manifestBytes),
    independentlyCheckedEdges:edges.size,interiorEdges,outerEdges,sharedEdgesBetweenInputTiles:sharedEdges,
    oldHoldoutsReused:false,preparationRerun:false,sourceQueries:0,gpuExecuted:false,
    scope:'Saved-capture boundary geometry transformation and CPU topology only; source error and GPU/FPS unqualified'};
  return {output,report};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {report}=probeConformingTerrainBoundary();
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify(report));
}
