import { restoreMeshReliefSource } from '../../engine/terrain/relief-mesh-source.mjs';
import { createPlanetMeshCover } from '../../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshRayScene } from '../../engine/terrain/planet-mesh-ray-scene.mjs';
import { snapshotMeshReliefSource } from '../../engine/terrain/relief-mesh-source.mjs';
import { prepareGeographicSectorHeightBounds } from '../../engine/terrain/geographic-sector-height-bounds.mjs';
import { createPlanetScreenErrorPlan } from '../../engine/terrain/planet-screen-error.mjs';
import { createOwnedPrimaryPlanetCover } from '../../engine/terrain/planet-screen-error-cover.mjs';
import { packPrimaryPlanetCover } from '../../engine/terrain/primary-planet-cover-packet.mjs';

let sourceId = 0, relief = null, radius = 0, planningSource = null,planningInterpolation=false;
self.addEventListener('message', event => {
  const { id, request } = event.data ?? {};
  try {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(request?.sourceId) || request.sourceId < 1) throw TypeError('Planet scene worker request');
    if(request.source){
      const next=restoreMeshReliefSource(request.source,{radius:request.radius});
      relief=next;radius=request.radius;sourceId=request.sourceId;planningSource=null;
    }
    if(!relief||sourceId!==request.sourceId||radius!==request.radius)throw Error('Planet scene worker source unavailable');
    if(request.operation==='screen-plan'||request.operation==='primary-cover'){
      const interpolationError=request.interpolationError??false;
      if(typeof interpolationError!=='boolean')throw TypeError('Worker interpolation capability');
      if(!planningSource||planningSource.generation!==request.generation||planningInterpolation!==interpolationError){
        planningSource=prepareGeographicSectorHeightBounds({snapshot:snapshotMeshReliefSource(relief,{radius}),generation:request.generation,interpolationError});
        planningInterpolation=interpolationError;
      }
      const options={source:planningSource,views:request.views,pixelError:request.pixelError,
        cells:request.cells,maxLeaves:request.maxLeaves,maxLevel:request.maxLevel,maxPayloadBytes:request.maxPayloadBytes};
      if(request.operation==='primary-cover'){
        const primary=packPrimaryPlanetCover(createOwnedPrimaryPlanetCover(options));
        self.postMessage({id,primary,viewKey:JSON.stringify(request.views)},Object.values(primary.streams).map(a=>a.buffer));return;
      }
      const plan=createPlanetScreenErrorPlan(options);
      self.postMessage({id,plan,viewKey:JSON.stringify(request.views)});return;
    }
    if(request.operation!==undefined&&request.operation!=='cook')throw TypeError('Planet scene worker operation');
    const cover=createPlanetMeshCover({generation:request.generation,radius,relief,
      refine:request.refine,cells:request.cells,maxLeaves:request.maxLeaves,maxLevel:23});
    const scene=createPlanetMeshRayScene(cover).exportPacket();
    self.postMessage({id,scene},[scene.data.buffer]);
  }catch(error){self.postMessage({id,error:String(error?.message??error)});}
});
