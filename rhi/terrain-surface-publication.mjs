import {createRebasedStaticSurface} from './rebased-static-surface.mjs';

/** Opt-in CPU-generation -> paired GPU owner. publish() is a frame-boundary
 * operation; encoding never switches owners mid-frame. No planet-clear policy. */
export function createTerrainSurfacePublication(device,{materials,triangleSource,
  createSurface=createRebasedStaticSurface,...limits}={}){
  if(typeof createSurface!=='function')throw TypeError('Paired surface factory required');
  let generation=0,active=null,pending=null,prepared=null,current=null,frame=null,closed=false;
  const jobs=new Set(),cleanupErrors=[],failedRetirements=new Set();
  const track=promise=>{
    const job=Promise.resolve(promise).catch(e=>cleanupErrors.push(e));jobs.add(job);
    job.finally(()=>jobs.delete(job));return job;
  };
  const release=value=>{if(value)track(Promise.resolve().then(()=>value.surface.dispose()).catch(e=>{
    failedRetirements.add(value);throw e;
  }));};
  const settle=(job,status,reason)=>job.resolve(Object.freeze({generation:job.generation,status,...(reason?{reason}:{} )}));
  function start(){
    if(closed||active||!pending)return;
    const job=active=pending;pending=null;
    const task=(async()=>{
      try{
        const tile=job.tile;
        const surface=await createSurface(device,{...limits,materials,triangleSource,planetMaterial:true,rayPlaneDepth:true,
          geometry:{meshes:[{...tile.mesh,materialIndex:0}],anchor:tile.frame.anchor,
            axes:tile.frame.axes,queryOrigin:tile.frame.anchor}});
        const value={generation:job.generation,surface};
        if(closed||job.generation!==generation){release(value);settle(job,closed?'disposed':'superseded');}
        else{prepared=value;settle(job,'prepared');}
      }catch(e){settle(job,closed?'disposed':job.generation!==generation?'superseded':'failed',String(e?.message??e).slice(0,256));}
      finally{active=null;start();}
    })();track(task);
  }
  const requireFrame=()=>{if(closed||!frame)throw Error('Begin terrain surface frame first');return frame.surface;};
  return Object.freeze({
    stage(value){
      if(closed)throw Error('Terrain surface publication disposed');
      const result=value?.result,g=value?.generation;
      if(!Number.isSafeInteger(g)||g<=generation||result?.status!=='sampled-target-met'||!result.tile
        ||result.referenceOnly!==true||result.runtimeAdmitted!==false||result.gpuCertified!==false
        ||result.interiorErrorCertified!==false)throw TypeError('Fresh qualified CPU terrain generation required');
      // Own all mutable CPU arrays before asynchronous pipeline preparation.
      const tile=structuredClone(result.tile);generation=g;release(prepared);prepared=null;
      if(pending)settle(pending,'superseded');
      const promise=new Promise(resolve=>{pending={generation:g,tile,resolve};});start();return promise;
    },
    publish(){
      if(closed||frame||!prepared)return false;
      const previous=current;current=prepared;prepared=null;release(previous);return true;
    },
    beginFrame(){
      if(closed||frame)throw Error('Terrain surface frame unavailable');
      if(!current)return false;
      current.surface.beginFrame();frame={...current,encodingAttempted:false};return true;
    },
    encodeRaster(encoder,index,options){const surface=requireFrame();frame.encodingAttempted=true;surface.encodeRaster(encoder,index,options);},
    encodeQueries(encoder,options){const surface=requireFrame();frame.encodingAttempted=true;surface.encodeQueries(encoder,options);},
    afterSubmit(encoder){requireFrame().afterSubmit(encoder);frame=null;},
    discard(encoder){const surface=requireFrame();if(frame.encodingAttempted)surface.discard(encoder);frame=null;},
    invalidate(){
      if(closed)return;
      if(frame)throw Error('Finish terrain frame before invalidation');
      if(generation===Number.MAX_SAFE_INTEGER)throw RangeError('Terrain generation exhausted');
      generation++;release(prepared);prepared=null;
      if(pending){settle(pending,'superseded');pending=null;}
      // An invalid source must fall back, not keep encoding stale geometry.
      release(current);current=null;
    },
    dispose(){
      if(closed)return;
      if(frame)throw Error('Finish terrain frame before disposal');
      closed=true;release(prepared);release(current);prepared=current=null;
      if(pending){settle(pending,'disposed');pending=null;}
    },
    async whenIdle(){while(jobs.size)await Promise.all([...jobs]);
      if(cleanupErrors.length)throw new AggregateError(cleanupErrors,'Terrain surface retirement');},
    retryRetirements(){
      cleanupErrors.length=0;const failed=[...failedRetirements];failedRetirements.clear();
      for(const value of failed)release(value);
    },
    snapshot:()=>Object.freeze({generation,active:active?.generation??null,pending:pending?.generation??null,
      prepared:prepared?.generation??null,current:current?.generation??null,frame:frame?.generation??null,
      failedRetirements:failedRetirements.size,closed})
  });
}
