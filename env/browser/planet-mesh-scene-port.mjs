import { snapshotMeshReliefSource } from '../../engine/terrain/relief-mesh-source.mjs';
import { restorePlanetMeshRayScene } from '../../engine/terrain/planet-mesh-ray-scene.mjs';
import { createPlanetMeshSceneResidency } from '../../engine/terrain/planet-mesh-scene-residency.mjs';
import { createPlanetReliefCohorts } from '../../engine/terrain/planet-relief-cohorts.mjs';
import { restorePrimaryPlanetCover } from '../../engine/terrain/primary-planet-cover-packet.mjs';

const cancelled=()=>new DOMException('Planet scene demand retired','AbortError');
function sourceLost(error){
  const failure=new Error(error?.message??String(error),{cause:error});
  failure.name=error?.name??'Error';
  failure.planetSourceLost=true;return failure;
}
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
  function settle(failure,packet,lost=false){
    const job=active;active=null;if(!job)return;
    if(job.signal?.aborted){job.reject(lost?sourceLost(cancelled()):cancelled());return;}
    if(failure){job.reject(lost?sourceLost(failure):failure);return;}
    try{
      if(job.operation==='primary-cover'){
        job.resolve(restorePrimaryPlanetCover(packet,{generation:job.generation,radius:job.radius,views:JSON.parse(job.viewKey),
          cells:job.cells,pixelError:job.pixelError,maxLeaves:job.maxLeaves}));return;
      }
      if(job.operation==='screen-plan'){
        if(!packet||packet.generation!==job.generation||packet.radius!==job.radius||packet.cells!==job.cells
          ||packet.pixelError!==job.pixelError||!Number.isFinite(packet.maximumPixelError)||packet.maximumPixelError<0
          ||packet.maximumPixelError>job.pixelError||packet.gpuAdmitted!==false||packet.visibilityCertified!==false||packet.normalsCertified!==false
          ||packet.plan?.generation!==job.generation||!Array.isArray(packet.plan?.cells)||packet.plan.cells.length<6||packet.plan.cells.length>job.maxLeaves
          ||!Array.isArray(packet.assessments)||packet.assessments.length!==packet.plan.cells.length)
          throw Error('Planet screen plan worker identity/budget');
        for(let i=0;i<packet.assessments.length;i++){
          const a=packet.assessments[i];
          if(!a||!Number.isFinite(a.pixels)||a.pixels<0||a.pixels>job.pixelError)throw Error('Planet screen plan worker assessment');
        }
        if(Math.max(...packet.assessments.map(a=>a.pixels))!==packet.maximumPixelError)throw Error('Planet screen plan worker maximum');
        job.resolve(Object.freeze(packet));return;
      }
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
      if(worker!==instance||!active||event.data?.id!==active.id)return;
      if(typeof event.data.error==='string'){resident=null;settle(Error(event.data.error),undefined,true);}
      else if(active.operation!=='cook'&&event.data.viewKey!==active.viewKey)settle(Error('Planet screen plan worker view identity'));
      else settle(null,active.operation==='screen-plan'?event.data.plan:active.operation==='primary-cover'?event.data.primary:event.data.scene);
    });
    for(const type of ['error','messageerror'])instance.addEventListener(type,event=>{
      if(worker!==instance)return;retire();settle(Error('Planet scene worker failed: '+(event.message??type)),undefined,true);
    });
  }
  function submit(request,{signal}={},operation='cook'){
      if(closed||active)return Promise.reject(Error('Planet scene port unavailable'));
      if(signal?.aborted)return Promise.reject(cancelled());
      return new Promise((resolve,reject)=>{
        try{
          ensure();
          if(sequence>=Number.MAX_SAFE_INTEGER||sourceSequence>=Number.MAX_SAFE_INTEGER)throw RangeError('Planet scene worker identity exhausted');
          const changed=resident?.source!==request.source;
          const sourceId=changed?++sourceSequence:resident.id;
          const payload={...request,operation,sourceId};if(!changed)delete payload.source;
          active={id:++sequence,operation,generation:request.generation,radius:request.radius,signal,resolve,reject,
            viewKey:operation!=='cook'?JSON.stringify(request.views):null,
            cells:request.cells??16,pixelError:request.pixelError??.75,maxLeaves:request.maxLeaves??512};
          worker.postMessage({id:active.id,request:payload},changed?transfers(request.source):[]);
          resident={source:request.source,id:sourceId};
        }catch(error){active=null;resident=null;reject(sourceLost(error));}
      });
  }
  return Object.freeze({
    cook:(request,options)=>submit(request,options,'cook'),
    plan:(request,options)=>submit(request,options,'screen-plan'),
    preparePrimary:(request,options)=>submit(request,options,'primary-cover'),
    dispose(){if(closed)return;closed=true;retire();const job=active;active=null;job?.reject(Error('Planet scene port disposed'));},
  });
}

export function createBrowserPlanetMeshScene({rhi,createWorker,primaryOnly=false,interpolationError=false}={}){
  if(typeof primaryOnly!=='boolean')throw TypeError('Primary-only planet scene mode');
  if(typeof interpolationError!=='boolean'||interpolationError&&!primaryOnly)throw TypeError('Primary interpolation capability');
  const port=createPlanetMeshScenePort({createWorker});
  const owner=createPlanetMeshSceneResidency({
    snapshot:(source,{radius})=>snapshotMeshReliefSource(source.relief,{radius}),
    cook:port.cook,plan:(request,options)=>request.primaryGeometry?port.preparePrimary({...request,interpolationError},options):port.plan(request,options),
    prepareGpu:(scene,options)=>{if(primaryOnly)throw Error('Primary-only scene cannot publish universal geometry');return rhi.preparePlanetMeshScene(scene,options);},
    invalidate:()=>primaryOnly?undefined:rhi.invalidatePlanetMeshScene(),
  });
  const cohorts=primaryOnly?null:createPlanetReliefCohorts({residency:owner,
    snapshot:(source,{radius})=>snapshotMeshReliefSource(source.relief,{radius}),cook:port.cook,
    prepareGpu:(packet,scene,options)=>rhi.preparePlanetReliefScene(packet,scene,options),
  });
  let latestDemand=null;
  return Object.freeze({...owner,
    request(input){latestDemand={...input,refine:input.refine?.map(cell=>({...cell}))};return primaryOnly?owner.requestSource(input):owner.request(input);},
    prepareRelief(packet,options){return primaryOnly?rhi.prepareGlobalRelief(packet,options):cohorts.prepare(packet,{...options,refine:options.refine??latestDemand?.refine??[]});},
    dispose(){port.dispose();const cleanup=cohorts?.dispose();return Promise.all([cleanup,owner.dispose()]);},
  });
}
