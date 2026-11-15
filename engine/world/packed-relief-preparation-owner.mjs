/** One running worker job + one latest pending snapshot. Stale CPU geometry can
 * never become ready. Callers still own GPU/physics qualification and upload. */
export function createPackedReliefPreparationOwner({createWorker,deadlineMs=10000}={}){
  if(typeof createWorker!=='function'||!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>60000)
    throw TypeError('Worker factory and bounded preparation deadline required');
  let generation=0,active=null,pending=null,ready=null,worker=null,timer=null,closed=false;
  const settle=(job,status,extra={})=>job.resolve(Object.freeze({generation:job.generation,status,...extra}));
  function detach(){
    clearTimeout(timer);timer=null;
    if(worker){worker.removeEventListener('message',message);worker.removeEventListener('error',error);
      worker.removeEventListener('messageerror',error);worker.terminate();worker=null;}
  }
  function fail(reason){
    detach();if(active){settle(active,active.generation===generation?'failed':'superseded',{reason});active=null;}
    start();
  }
  function error(){fail('worker-error');}
  function message(event){
    if(!active)return;
    const reply=event.data;
    if(reply?.generation!==active.generation){fail('protocol-generation');return;}
    const job=active;active=null;clearTimeout(timer);timer=null;
    if(job.generation!==generation)settle(job,'superseded');
    else if(reply.error)settle(job,'failed',{reason:String(reply.error).slice(0,256)});
    else if(reply.result?.status==='sampled-target-met'&&reply.result.tile
      &&reply.result.referenceOnly===true&&reply.result.runtimeAdmitted===false
      &&reply.result.gpuCertified===false&&reply.result.interiorErrorCertified===false){
      ready=Object.freeze({generation:job.generation,result:reply.result});settle(job,'ready');
    }else settle(job,'rejected',{reason:reply.result?.status??'invalid-result'});
    start();
  }
  function start(){
    if(closed||active||!pending)return;
    active=pending;pending=null;
    try{
      if(!worker){worker=createWorker();worker.addEventListener('message',message);
        worker.addEventListener('error',error);worker.addEventListener('messageerror',error);}
      timer=setTimeout(()=>fail('deadline'),deadlineMs);
      worker.postMessage(active.payload,[active.payload.packet.buffer]);active.payload=null;
    }catch{fail('worker-start');}
  }
  return Object.freeze({
    request({packet,frame,latitude,longitude,policy={}}={}){
      if(closed)throw Error('Terrain preparation owner disposed');
      if(!(packet instanceof Float32Array)||packet.byteLength>64*1024*1024||packet.byteLength===0
        ||(typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer))
        throw TypeError('Bounded owned terrain packet required');
      const vector=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
      const policyKeys=['initialSegments','targetErrorMeters','maxTriangles','maxSampleCalls','maxRounds',
        'maxIterations','tolerance','maxLocalMeters'];
      if(!vector(frame?.cameraPosition,3)||!vector(frame?.bodyCenter,3)||!Number.isFinite(frame.bodyRadius)
        ||!Number.isFinite(frame.cameraHeight)||!vector(latitude,2)||!vector(longitude,2)
        ||!policy||typeof policy!=='object'||Object.keys(policy).some(k=>!policyKeys.includes(k)||!Number.isFinite(policy[k])))
        throw TypeError('Bounded terrain descriptor required');
      // Snapshot before yielding; transferring the copy never detaches caller data.
      const descriptor={frame:{cameraPosition:frame.cameraPosition.slice(),bodyCenter:frame.bodyCenter.slice(),
        bodyRadius:frame.bodyRadius,cameraHeight:frame.cameraHeight},latitude:latitude.slice(),longitude:longitude.slice(),policy:{...policy}};
      const payload={...descriptor,packet:new Float32Array(packet),generation:generation+1};
      if(generation>=Number.MAX_SAFE_INTEGER)throw RangeError('Terrain generation exhausted');
      generation++;ready=null;
      if(pending)settle(pending,'superseded');
      const promise=new Promise(resolve=>{pending={generation,payload,resolve};});start();
      return Object.freeze({generation,promise});
    },
    takeReady(){const value=ready;ready=null;return value;},
    invalidate(){
      if(closed)return;
      if(generation>=Number.MAX_SAFE_INTEGER)throw RangeError('Terrain generation exhausted');
      generation++;ready=null;if(pending){settle(pending,'superseded');pending=null;}
    },
    dispose(){
      if(closed)return;closed=true;ready=null;detach();
      for(const job of [active,pending])if(job)settle(job,'disposed');active=pending=null;
    },
    snapshot:()=>Object.freeze({generation,active:active?.generation??null,pending:pending?.generation??null,
      ready:ready?.generation??null,closed})
  });
}
