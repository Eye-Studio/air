import { snapshotMeshReliefSource } from '../../engine/terrain/relief-mesh-source.mjs';
import { restorePlanetMeshRayScene } from '../../engine/terrain/planet-mesh-ray-scene.mjs';
import { createPlanetMeshSceneResidency } from '../../engine/terrain/planet-mesh-scene-residency.mjs';
import { createPlanetReliefCohorts } from '../../engine/terrain/planet-relief-cohorts.mjs';

const cancelled=()=>new DOMException('Planet scene demand retired','AbortError');
function transfers(value, buffers=new Set()){
  if(ArrayBuffer.isView(value))buffers.add(value.buffer);
  else if(value&&typeof value==='object')for(const part of Object.values(value))transfers(part,buffers);
  return [...buffers];
}

/** One lazy worker, one resident source there and one real in-flight cook.
 * A LOD-only request references the resident source rather than copying its
 * multi-megabyte tree again. Abort drains the actual synchronous worker cook.
 */
export function createPlanetMeshScenePort({createWorker=()=>new Worker(new URL(typeof AIR_PLANET_SCENE_WORKER_URL==='undefined'
  ? './planet-mesh-scene-worker.mjs' : AIR_PLANET_SCENE_WORKER_URL,import.meta.url),
  {type:'module',name:'air-planet-scene'})}={}){
  if(typeof createWorker!=='function')throw TypeError('Planet scene worker factory');
  let worker=null,active=null,closed=false,sequence=0,sourceSequence=0,resident=null;
  function settle(failure,packet){
    const job=active;active=null;if(!job)return;
    if(job.signal?.aborted){job.reject(cancelled());return;}
    if(failure){job.reject(failure);return;}
    try{
      const scene=restorePlanetMeshRayScene(packet);
      if(scene.generation!==job.generation||scene.radius!==job.radius)throw Error('Planet scene worker identity');
      job.resolve(scene);
    }catch(error){job.reject(error);}
  }
  function retire(){const previous=worker;worker=null;resident=null;previous?.terminate();}
  function ensure(){
    if(worker)return;
    const instance=createWorker();worker=instance;
    instance.addEventListener('message',event=>{
      if(worker!==instance||event.data?.id!==active?.id)return;
      if(typeof event.data.error==='string'){resident=null;settle(Error(event.data.error));}
      else settle(null,event.data.scene);
    });
    for(const type of ['error','messageerror'])instance.addEventListener(type,event=>{
      if(worker!==instance)return;retire();settle(Error('Planet scene worker failed: '+(event.message??type)));
    });
  }
  return Object.freeze({
    cook(request,{signal}={}){
      if(closed||active)return Promise.reject(Error('Planet scene port unavailable'));
      if(signal?.aborted)return Promise.reject(cancelled());
      return new Promise((resolve,reject)=>{
        try{
          ensure();
          if(sequence>=Number.MAX_SAFE_INTEGER||sourceSequence>=Number.MAX_SAFE_INTEGER)throw RangeError('Planet scene worker identity exhausted');
          const changed=resident?.source!==request.source;
          const sourceId=changed?++sourceSequence:resident.id;
          const payload={...request,sourceId};if(!changed)delete payload.source;
          active={id:++sequence,generation:request.generation,radius:request.radius,signal,resolve,reject};
          worker.postMessage({id:active.id,request:payload},changed?transfers(request.source):[]);
          resident={source:request.source,id:sourceId};
        }catch(error){active=null;resident=null;reject(error);}
      });
    },
    dispose(){if(closed)return;closed=true;retire();const job=active;active=null;job?.reject(Error('Planet scene port disposed'));},
  });
}

export function createBrowserPlanetMeshScene({rhi,createWorker}={}){
  const port=createPlanetMeshScenePort({createWorker});
  const owner=createPlanetMeshSceneResidency({
    snapshot:(source,{radius})=>snapshotMeshReliefSource(source.relief,{radius}),
    cook:port.cook,prepareGpu:(scene,options)=>rhi.preparePlanetMeshScene(scene,options),invalidate:()=>rhi.invalidatePlanetMeshScene(),
  });
  const cohorts=createPlanetReliefCohorts({residency:owner,
    snapshot:(source,{radius})=>snapshotMeshReliefSource(source.relief,{radius}),cook:port.cook,
    prepareGpu:(packet,scene,options)=>rhi.preparePlanetReliefScene(packet,scene,options),
  });
  let latestDemand=null;
  return Object.freeze({...owner,
    request(input){latestDemand={...input,refine:input.refine?.map(cell=>({...cell}))};return owner.request(input);},
    prepareRelief(packet,options){return cohorts.prepare(packet,{...options,refine:options.refine??latestDemand?.refine??[]});},
    dispose(){port.dispose();const cleanup=cohorts.dispose();return Promise.all([cleanup,owner.dispose()]);},
  });
}
