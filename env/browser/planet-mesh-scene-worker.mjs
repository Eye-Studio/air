import { restoreMeshReliefSource } from '../../engine/terrain/relief-mesh-source.mjs';
import { createPlanetMeshCover } from '../../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshRayScene } from '../../engine/terrain/planet-mesh-ray-scene.mjs';

let sourceId = 0, relief = null, radius = 0;
self.addEventListener('message', event => {
  const { id, request } = event.data ?? {};
  try {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(request?.sourceId) || request.sourceId < 1) throw TypeError('Planet scene worker request');
    if(request.source){
      const next=restoreMeshReliefSource(request.source,{radius:request.radius});
      relief=next;radius=request.radius;sourceId=request.sourceId;
    }
    if(!relief||sourceId!==request.sourceId||radius!==request.radius)throw Error('Planet scene worker source unavailable');
    const cover=createPlanetMeshCover({generation:request.generation,radius,relief,
      refine:request.refine,cells:request.cells,maxLeaves:request.maxLeaves,maxLevel:23});
    const scene=createPlanetMeshRayScene(cover).exportPacket();
    self.postMessage({id,scene},[scene.data.buffer]);
  }catch(error){self.postMessage({id,error:String(error?.message??error)});}
});
