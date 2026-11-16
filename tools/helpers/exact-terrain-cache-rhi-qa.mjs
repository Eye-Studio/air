import assert from 'node:assert/strict';
import {createExactTerrainRootGpuCache} from '../../rhi/exact-terrain-root-cache.mjs';
import {createExactTerrainRootPipelines} from '../../rhi/exact-terrain-root-pipelines.mjs';
import {createExactTerrainRootKeyCapture} from '../../engine/render/exact-terrain-root-key.mjs';

const owned=(a,type)=>Object.prototype.toString.call(a)==='[object '+type+']'
  &&Object.prototype.toString.call(a.buffer)==='[object ArrayBuffer]';
const object=a=>a!==null&&typeof a==='object';
const raw=a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength);
const integer=(n,min,max)=>Number.isSafeInteger(n)&&!Object.is(n,-0)&&n>=min&&n<=max;
const flags=Object.freeze({gpuValidated:false,sourceAuthenticityProven:false,qualityAccepted:false,performanceAccepted:false,runtimeActivated:false});

/** Isolated QA lifecycle, not a renderer hook or benchmark.
 * viewSlotIdentity must persist across frames. sourceLeaseProvider is synchronous
 * and must pin the actual immutable field used by the declared source/frame key.
 * For warm frames it receives the actual scene group; the caller must know its
 * physical field binding. Handles/keys cannot prove that binding or its bytes.
 * afterWarmSubmit is caller attestation of actual submission; discarded encoders
 * must never be submitted. No raster-seed beginFrame lifecycle is assumed.
 */
export function createExactTerrainCacheRhiQa({device,packet,sourceFrames,sourceKey,rayKey,samplePhase,
  sourceIdentity,sourceGeneration,shaderBankIdentity,viewSlotIdentity,viewSlot=0,eye=0,width=512,height=320,
  sourceLeaseProvider,save=async()=>{},ownerFactory=createExactTerrainRootGpuCache,pipelineFactory=createExactTerrainRootPipelines}={}){
  assert.ok(device?.queue&&typeof device.createBuffer==='function');
  assert.ok(owned(packet,'Float32Array')&&packet.length>=16&&packet[0]===4&&packet.byteLength<=64*1024*1024&&packet.every(Number.isFinite),'owned finite v4 packet');
  assert.ok(owned(sourceFrames,'Float32Array')&&sourceFrames.length>0&&sourceFrames.length<=256&&sourceFrames.every(Number.isFinite));
  for(const [v,max]of [[sourceKey,4096],[rayKey,4096],[samplePhase,256]])assert.ok(owned(v,'Uint8Array')&&v.length>0&&v.length<=max);
  assert.ok([sourceIdentity,shaderBankIdentity,viewSlotIdentity].every(object));
  assert.ok(integer(sourceGeneration,1,Number.MAX_SAFE_INTEGER)&&integer(width,1,4096)&&integer(height,1,4096)&&integer(viewSlot,0,3)&&integer(eye,0,3));
  assert.ok([sourceLeaseProvider,save,ownerFactory,pipelineFactory].every(v=>typeof v==='function'));
  const fieldBytes=new Uint8Array(raw(packet)),base={source:sourceIdentity,sourceGeneration,shaderBank:shaderBankIdentity,view:viewSlotIdentity,eye,
    sourceFrames:sourceFrames.slice(),sourceKey:sourceKey.slice(),rayKey:rayKey.slice(),samplePhase:samplePhase.slice()};
  const releases=new Set(),usedPhysical=new WeakSet(),errors=[],ledgers=[];
  let adapter=null,cache=null,keys=null,field=null,publishedKey=null,frame=null,cold=false,prepared=false,closed=false,lost=false,preparing=null,disposing=null;
  let fieldDestroyed=false,cacheDisposed=false,pins=0,released=0,uploads=0,warmFrames=0,targetGeneration=null;
  device.lost?.then(()=>{lost=true;});
  const live=()=>assert.ok(!closed,'QA helper closed');
  function keyInputs(overrides={}){
    assert.ok(overrides&&Object.keys(overrides).every(n=>Object.hasOwn(base,n)),'only explicit physical key overrides');
    const out={...base,...overrides};
    for(const name of ['sourceFrames','sourceKey','rayKey','samplePhase']){
      assert.ok(owned(out[name],name==='sourceFrames'?'Float32Array':'Uint8Array'));out[name]=out[name].slice();
    }
    return out;
  }
  function context(uniforms,viewport,physical=base){
    assert.ok(owned(uniforms,'Float32Array')&&uniforms.length===124,'actual packed F32 uniforms');
    const rect=Array.isArray(viewport)?viewport.slice():[viewport?.x,viewport?.y,viewport?.width,viewport?.height];
    const value={...physical,uniforms:uniforms.slice(),width,height,viewport:rect};keys.measure(value);return value;
  }
  function pin(kind,ctx,inputs){
    const provided=sourceLeaseProvider(Object.freeze({kind,fieldBuffer:kind==='cold'?field:undefined,
      sceneBindGroup:inputs?.sceneBindGroup,source:ctx.source,sourceGeneration:ctx.sourceGeneration,shaderBank:ctx.shaderBank,
      sourceFrames:ctx.sourceFrames.slice(),sourceKey:ctx.sourceKey.slice()}));
    assert.ok(object(provided)&&!usedPhysical.has(provided)&&typeof provided.then!=='function'&&typeof provided.release==='function','fresh synchronous physical source lease');
    usedPhysical.add(provided);const release=provided.release.bind(provided);let completion=null;pins++;
    const wrapped={...provided,release(){
      if(completion)return completion;
      const work=Promise.resolve().then(()=>release()).then(()=>{released++;}).catch(error=>{errors.push(String(error));throw error;})
        .finally(()=>releases.delete(work));completion=work;releases.add(work);work.catch(()=>{});return work;
    }};
    try{
      assert.ok(owned(provided.sourceFrames,'Float32Array')&&owned(provided.sourceKey,'Uint8Array'),'owned physical source-frame key');
      assert.ok(!Object.hasOwn(provided,'uniformBuffer')&&!Object.hasOwn(provided,'sceneGroup'),'no borrowed mutable cold uniforms');
      if(kind==='cold')assert.equal(provided.field,field,'cold source must use private immutable upload');
      wrapped.sourceFrames=provided.sourceFrames.slice();wrapped.sourceKey=provided.sourceKey.slice();return wrapped;
    }catch(error){wrapped.release().catch(()=>{});throw error;}
  }
  async function freeOwned(){
    if(cache&&!cacheDisposed){await cache.dispose();cacheDisposed=true;}
    await Promise.allSettled([...releases]);
    if(field&&!fieldDestroyed){if(!lost)await device.queue.onSubmittedWorkDone();field.destroy();fieldDestroyed=true;}
    if(errors.length)throw new AggregateError(errors.map(e=>Error(e)),'Source lease cleanup failed');
  }
  const api={
    async prepare(options){
      live();assert.ok(!preparing&&!prepared,'prepare exactly once');
      preparing=(async()=>{
        try{
          adapter=await pipelineFactory({...options,device});live();assert.equal(adapter.metadataBytes,144);
          keys=createExactTerrainRootKeyCapture({projection:adapter.projection});
          cache=ownerFactory({device,projection:adapter.projection,width,height});
          field=device.createBuffer({label:'qa-exact-terrain-private-field',size:fieldBytes.byteLength,usage:128|8});
          device.queue.writeBuffer(field,0,fieldBytes);uploads++;
          prepared=true;
        }catch(error){try{await freeOwned();}catch(cleanup){throw new AggregateError([error,cleanup],'QA prepare and cleanup failed');}throw error;}
      })();return preparing;
    },
    async coldFill({uniforms,viewport,maxAdvances=4}={}){
      live();assert.ok(prepared&&!cold&&!frame&&!publishedKey,'idle unpublished prepared helper');assert.ok(integer(maxAdvances,0,4),'at most four explicit advances');
      const ctx=context(uniforms,viewport),key=keys.capture(ctx);let writer=null,encoder=null,submitted=false,scope=false,physical=null;
      cold=true;
      try{
        physical=pin('cold',ctx);writer=cache.prepare(ctx,physical);
        for(let chunk=0;chunk<=maxAdvances;chunk++){
          encoder=device.createCommandEncoder({label:'qa-exact-terrain-cold-'+chunk});submitted=false;
          device.pushErrorScope('validation');scope=true;
          if(chunk===0)cache.encodeSeed(writer,encoder,target=>adapter.encodeSeed(target));
          else cache.encodeAdvance(writer,encoder,target=>adapter.encodeAdvance(target));
          device.queue.submit([encoder.finish()]);submitted=true;
          const validation=device.popErrorScope();scope=false;
          const readiness=await cache.afterSubmit(writer,encoder,validation);encoder=null;
          ledgers.push(Object.freeze({chunk,stage:chunk===0?'seed':'advance',readiness:Object.freeze({...readiness})}));
          if(readiness.ready){assert.equal(cache.publish(writer,ctx),true);publishedKey=key;
            await save('exact-terrain-cold-ledgers.json',ledgers);return Object.freeze({ready:true,advances:chunk,ledgers:Object.freeze(ledgers.slice())});}
        }
        throw Error('Pending after bounded cold fill; no publication or automatic extra chunks');
      }catch(error){
        const failures=[error];
        if(scope)try{await device.popErrorScope();}catch(e){failures.push(e);}
        try{
          if(writer&&encoder&&!submitted)await cache.discard(writer,encoder);
          else if(writer&&cache.status().writer&&cache.status().writer!=='quarantined')await cache.cancel(writer);
          else if(!writer&&physical)await physical.release();
        }catch(e){failures.push(e);}
        if(failures.length>1)throw new AggregateError(failures,'Cold fill and cleanup failed');throw error;
      }finally{cold=false;}
    },
    beginWarmFrame(overrides={}){
      live();assert.ok(prepared&&publishedKey&&!cold&&!frame,'idle published warm frame');
      frame={physical:keyInputs(overrides),state:'open',lease:null,encoder:null,promise:null};
    },
    encodeWarmPrimary(inputs){
      live();assert.ok(frame?.state==='open','begin exactly one warm frame');
      assert.ok(inputs?.encoder&&inputs.sceneBindGroup&&inputs.primaryBindGroup);
      assert.equal(inputs.targetWidth,width);assert.equal(inputs.targetHeight,height);assert.equal(inputs.viewSlot,viewSlot);
      assert.ok(integer(inputs.targetGeneration,1,Number.MAX_SAFE_INTEGER));
      if(targetGeneration!==null)assert.equal(inputs.targetGeneration,targetGeneration,'target generation changed; recreate QA helper');
      const ctx=context(inputs.uniforms,inputs.viewport,frame.physical);
      assert.ok(keys.equals(publishedKey,keys.capture(ctx)),'exact terrain cache key miss; no silent fallback');
      const physical=pin('warm',ctx,inputs);frame.encoder=inputs.encoder;
      try{
        frame.lease=cache.acquire(ctx,inputs.encoder,physical);assert.ok(frame.lease,'GPU cache miss; no silent fallback');frame.state='encoded';
        cache.encodeRead(frame.lease,inputs.encoder,target=>adapter.encodeRead({...target,sceneBindGroup:inputs.sceneBindGroup,
          primaryBindGroup:inputs.primaryBindGroup,viewport:inputs.viewport}));targetGeneration=inputs.targetGeneration;return true;
      }catch(error){frame.state='poisoned';if(!frame.lease)physical.release().catch(()=>{});throw error;}
    },
    afterWarmSubmit(validation){
      live();assert.ok(frame?.state==='encoded','encoded warm frame submitted by caller');
      assert.ok(validation&&typeof validation.then==='function','explicit submitted validation promise');
      const current=frame,completion=cache.afterSubmit(current.lease,current.encoder,validation);current.state='waiting';
      const work=completion.then(value=>{warmFrames++;return value;})
        .finally(()=>{if(frame===current)frame=null;});current.promise=work;work.catch(()=>{});return work;
    },
    async discardWarm(){
      live();assert.ok(frame&&frame.state!=='waiting','only never-submitted warm frame');const current=frame;
      try{if(current.lease)await cache.discard(current.lease,current.encoder);}finally{if(frame===current)frame=null;}
    },
    probeKey({uniforms,viewport,physical={}}={}){
      live();assert.ok(prepared&&!cold,'prepared key probe');const ctx=context(uniforms,viewport,keyInputs(physical));
      return Object.freeze({accepted:!!publishedKey&&keys.equals(publishedKey,keys.capture(ctx)),cpuAdmissionOnly:true,gpuWork:0,uploads:0});
    },
    status(){return Object.freeze({prepared,closed,cold,warmState:frame?.state??null,published:!!publishedKey,
      fieldUploads:uploads,privateFieldBytes:fieldBytes.byteLength,pins,sourceReleases:released,warmFrames,
      coldLedger:Object.freeze(ledgers.slice()),cache:cache?.status()??null,
      cleanup:Object.freeze({cacheDisposed,privateFieldDestroyed:fieldDestroyed,pendingReleases:releases.size,errors:Object.freeze(errors.slice())}),...flags});},
    dispose(){
      if(disposing)return disposing;
      if(frame&&frame.state!=='waiting')return Promise.reject(Error('Discard never-submitted warm frame before dispose'));
      if(cold)return Promise.reject(Error('Finish coldFill before dispose'));
      closed=true;const work=(async()=>{if(preparing)await preparing.catch(()=>{});if(frame?.promise)await frame.promise.catch(()=>{});await freeOwned();})();
      disposing=work;work.catch(()=>{if(!fieldDestroyed&&disposing===work)disposing=null;});return work;
    }
  };
  return Object.freeze(api);
}
