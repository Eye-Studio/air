import {createExactTerrainRootKeyCapture} from '../engine/render/exact-terrain-root-key.mjs';
import {validateExactTerrainLedger} from '../shaders/webgpu/exact-terrain-root-producer.mjs';

const CAPACITY=4096,MAX_BYTES=8*1024*1024,MAX_READERS=8;
const require=(ok,message)=>{if(!ok)throw TypeError('Exact terrain GPU cache: '+message);};
const object=v=>v!==null&&typeof v==='object';
const integer=(v,min,max)=>Number.isSafeInteger(v)&&!Object.is(v,-0)&&v>=min&&v<=max;
const bytes=a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength);
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const flags=Object.freeze({gpuCompletionProven:false,sourceAuthenticityProven:false,firstRootCertified:false,runtimeAdmitted:false});

/** OFF resource contract only: callbacks compile/bind/dispatch externally.
 * Source leases transfer on accepted prepare/acquire only. They must pin an
 * immutable field and its declared frame/key until release(), which runs after
 * all submitted uses fence (or confirmed device loss). No borrowed scene-uniform
 * group is accepted; cold callbacks receive this owner's private uniform buffer.
 * Call afterSubmit ONLY after actual queue.submit. Discarded encoders MUST never
 * be submitted later. Callback resources are borrowed and cannot escape leases.
 * CPU keys, ledger counters and callback promises do not prove actual bindings,
 * GPU execution, or that publish() was called at a real frame boundary.
 */
export function createExactTerrainRootGpuCache({device,projection,width,height,maxBytes=MAX_BYTES}={}){
  require(device&&['createTexture','createBuffer'].every(n=>typeof device[n]==='function')
    &&typeof device.queue?.writeBuffer==='function'&&typeof device.queue?.onSubmittedWorkDone==='function','device ports');
  require(integer(width,1,4096)&&integer(height,1,4096)&&integer(maxBytes,1,MAX_BYTES),'bounded extent/8MiB budget');
  const keys=createExactTerrainRootKeyCapture({projection});
  require(keys.projection.wordCount===124&&keys.projection.words.length===25,'124-word/25-lane/144B consumer ABI');
  const uniformBytes=124*4,metadataBytes=144,textureBytes=width*height*16;
  const allocatedBytes=2*textureBytes+CAPACITY*112+32*3+uniformBytes+metadataBytes*2;
  require(allocatedBytes<=maxBytes,'resource byte budget before allocation');
  require(CAPACITY*112<=(device.limits?.maxStorageBufferBindingSize??0)
    &&Math.max(CAPACITY*112,uniformBytes)<=(device.limits?.maxBufferSize??0)
    &&Math.max(width,height)<=(device.limits?.maxTextureDimension2D??0),'enabled device limits');
  const owned=[],own=x=>(owned.push(x),x),slots=[];
  let queue,ledger,staging,params,uniform;
  try{
    for(let i=0;i<2;i++){
      const texture=own(device.createTexture({label:'exact-terrain-root-'+i,size:[width,height],format:'rgba32uint',usage:4|8}));
      const metadata=own(device.createBuffer({label:'exact-terrain-root-meta-'+i,size:metadataBytes,usage:64|8}));
      slots.push({texture,view:texture.createView(),metadata,phase:'free',readers:0,key:null,epoch:0});
    }
    queue=own(device.createBuffer({label:'exact-terrain-root-pending',size:CAPACITY*112,usage:128}));
    ledger=own(device.createBuffer({label:'exact-terrain-root-ledger',size:32,usage:128|4|8}));
    staging=own(device.createBuffer({label:'exact-terrain-root-ledger-read',size:32,usage:1|8}));
    params=own(device.createBuffer({label:'exact-terrain-root-params',size:32,usage:64|8}));
    uniform=own(device.createBuffer({label:'exact-terrain-root-private-frame',size:uniformBytes,usage:64|8}));
  }catch(error){const failures=[error];for(const r of owned.reverse())try{r.destroy();}catch(e){failures.push(e);}
    if(failures.length>1)throw new AggregateError(failures,'Allocation rollback failed');throw error;}
  const remaining=new Set(owned);
  const leases=new WeakMap(),physicalUsed=new WeakSet(),readers=new Set(),jobs=new Set(),releaseJobs=new Set(),viewIds=new WeakMap(),sourceGenerations=new WeakMap();
  const cleanupErrors=[];let writer=null,active=null,epoch=0,nextView=0,closed=false,lost=false,closing=null,destroyed=false;
  device.lost?.then(()=>{lost=true;active=null;if(writer)writer.stale=true;});
  const live=()=>require(!closed&&!lost&&!slots.some(s=>s.phase==='quarantined'),'closed, lost or quarantined');
  const get=lease=>{require(object(lease)&&leases.has(lease),'known owner lease');return leases.get(lease);};
  const capture=context=>{const key=keys.capture(context);require(key.width===width&&key.height===height,'owner extent');return key;};
  function sourcePin(sourceLease,context){
    require(object(sourceLease)&&!physicalUsed.has(sourceLease)&&object(sourceLease.field)&&typeof sourceLease.release==='function','fresh explicit physical source lease');
    require(sourceLease.source===context.source&&sourceLease.sourceGeneration===context.sourceGeneration&&sourceLease.shaderBank===context.shaderBank,'physical source identity');
    require(Object.prototype.toString.call(sourceLease.sourceKey)==='[object Uint8Array]'
      &&Object.prototype.toString.call(sourceLease.sourceKey.buffer)==='[object ArrayBuffer]'
      &&same(sourceLease.sourceKey,context.sourceKey),'physical source key');
    require(Object.prototype.toString.call(sourceLease.sourceFrames)==='[object Float32Array]'
      &&Object.prototype.toString.call(sourceLease.sourceFrames.buffer)==='[object ArrayBuffer]'
      &&same(bytes(sourceLease.sourceFrames),bytes(context.sourceFrames)),'physical source-frame bytes');
    require(!Object.hasOwn(sourceLease,'uniformBuffer')&&!Object.hasOwn(sourceLease,'sceneGroup'),'no mutable borrowed scene uniforms');
    return {original:sourceLease,field:sourceLease.field,release:sourceLease.release.bind(sourceLease),completion:null};
  }
  function releasePin(record){
    if(record.pin.completion)return record.pin.completion;
    const job=Promise.resolve().then(()=>record.pin.release()).catch(error=>{cleanupErrors.push(error);throw error;})
      .finally(()=>releaseJobs.delete(job));record.pin.completion=job;releaseJobs.add(job);job.catch(()=>{});return job;
  }
  function retire(record){
    if(record.kind==='reader'){
      if(readers.delete(record))record.slot.readers--;
      if(record.slot!==active&&record.slot.readers===0&&record.slot.phase!=='writing'&&record.slot.phase!=='quarantined')record.slot.phase='free';
    }else if(writer===record){writer=null;if(record.slot!==active)record.slot.phase='free';}
    record.phase='retired';
  }
  async function finish(record){try{await releasePin(record);}finally{retire(record);}}
  function invalidate(){active=null;if(writer){writer.stale=true;
      if(['prepared','pending','ready'].includes(writer.phase))finish(writer).catch(()=>{});}
    for(const s of slots)if(s.readers===0&&s.phase==='published')s.phase='free';}
  function encode(record,encoder,callback,stage){
    live();require(object(encoder)&&typeof callback==='function','encoder and synchronous callback');
    if(record.kind==='writer'){
      require(record===writer&&!record.stale&&((stage==='seed'&&record.phase==='prepared')||(stage==='advance'&&record.phase==='pending')),'single explicit seed/advance stage');
      require(encoder!==record.previousEncoder,'fresh encoder per submitted chunk');
    }else require(stage==='read'&&record.phase==='acquired'&&record.encoder===encoder,'reserved original reader encoder');
    record.encoder=encoder;record.stage=stage;record.phase='encoded';
    try{
      if(stage==='seed')encoder.clearBuffer(ledger,0,32);
      const dispatch=stage==='seed'?[Math.ceil(record.key.viewport[2]/8),Math.ceil(record.key.viewport[3]/8),1]
        :stage==='advance'?[Math.ceil(record.readiness.queued/64),1,1]:null;
      const targets=record.kind==='writer'?{targetView:record.slot.view,queueBuffer:queue,ledgerBuffer:ledger,paramsBuffer:params,
        uniformBuffer:uniform,fieldBuffer:record.pin.field,capacity:CAPACITY,dispatch:Object.freeze(dispatch),chunkSteps:1024}
        :{rootView:record.slot.view,metadataBuffer:record.slot.metadata,fieldBuffer:record.pin.field};
      const result=callback(Object.freeze({...targets,encoder,epoch:record.slot.epoch}));
      if(result&&typeof result.then==='function'){Promise.resolve(result).catch(()=>{});throw Error('Synchronous encode callback required');}
      require(result!==false,'encode callback refused; discard encoder');
      if(record.kind==='writer')encoder.copyBufferToBuffer(ledger,0,staging,0,32);
    }catch(error){record.phase='poisoned';throw error;}
  }
  const api={
    width,height,maxBytes,allocatedBytes,capacity:CAPACITY,metadataBytes,...flags,
    prepare(context,sourceLease){
      live();require(!writer,'one cold writer');const key=capture(context),seen=sourceGenerations.get(key.source);
      require(seen===undefined||key.sourceGeneration>=seen,'source generation must not rewind');
      require(!active||!keys.equals(key,active.key),'already published: acquire a reader');
      const slot=slots.find(s=>s!==active&&s.readers===0&&s.phase==='free')??slots.find(s=>s===active&&s.readers===0);
      require(slot,'both texture slots leased');require(epoch<0xffffffff,'epoch exhausted; recreate owner');
      const pin=sourcePin(sourceLease,context),view=viewIds.get(key.view)??nextView+1;require(view<=0xffffffff,'view tag exhausted');
      const frame=new Uint8Array(bytes(context.uniforms)),selected=keys.projectedWords(key);
      const parameterWords=new Uint32Array([width,height,epoch+1,view,...key.viewport]),metadataWords=new Uint32Array(36);
      metadataWords.set([width,height,epoch+1,1,...key.viewport]);metadataWords.set(selected,8);
      // No lease is accepted until every argument/budget/slot check has passed.
      invalidate();epoch++;if(!viewIds.has(key.view)){viewIds.set(key.view,view);nextView=view;}
      slot.key=key;slot.epoch=epoch;slot.phase='writing';physicalUsed.add(sourceLease);sourceGenerations.set(key.source,key.sourceGeneration);
      const lease=Object.freeze({kind:'writer',epoch}),record={kind:'writer',lease,key,slot,pin,phase:'prepared',view,stale:false,encoder:null};
      leases.set(lease,record);writer=record;
      try{device.queue.writeBuffer(uniform,0,frame);device.queue.writeBuffer(params,0,parameterWords);device.queue.writeBuffer(slot.metadata,0,metadataWords);}
      catch(error){record.stale=true;record.phase='failed';finish(record).catch(()=>{});throw error;}
      return lease;
    },
    encodeSeed(lease,encoder,callback){const r=get(lease);require(r.kind==='writer','writer lease');encode(r,encoder,callback,'seed');},
    encodeAdvance(lease,encoder,callback){const r=get(lease);require(r.kind==='writer','writer lease');encode(r,encoder,callback,'advance');},
    acquire(context,encoder,sourceLease){
      live();require(object(encoder),'reader encoder');const key=capture(context);
      if(!active||!keys.equals(key,active.key))return null;
      require(readers.size<MAX_READERS,'bounded reader leases');const pin=sourcePin(sourceLease,context),slot=active;
      const lease=Object.freeze({kind:'reader',epoch:slot.epoch}),record={kind:'reader',lease,key,slot,pin,phase:'acquired',encoder};
      physicalUsed.add(sourceLease);slot.readers++;readers.add(record);leases.set(lease,record);return lease;
    },
    encodeRead(lease,encoder,callback){const r=get(lease);require(r.kind==='reader','reader lease');encode(r,encoder,callback,'read');},
    afterSubmit(lease,encoder,validation){
      require(!closed&&!lost,'closed or lost');const r=get(lease);require(r.phase==='encoded'&&r.encoder===encoder,'encoded lease/original actually-submitted encoder');
      require(validation&&typeof validation.then==='function','explicit validation promise');r.phase='waiting';
      const fence=Promise.resolve().then(()=>device.queue.onSubmittedWorkDone());
      const job=Promise.allSettled([validation,fence]).then(async settled=>{
        const errors=settled.filter(x=>x.status==='rejected').map(x=>x.reason);
        if(settled[0].status==='fulfilled'&&settled[0].value!==null&&settled[0].value!==undefined)errors.push(settled[0].value);
        if(settled[1].status==='rejected'&&!lost){active=null;r.phase='quarantined';r.slot.phase='quarantined';throw new AggregateError(errors,'Unfenced GPU lease quarantined');}
        if(errors.length||lost){if(r.slot===active)invalidate();await finish(r);throw new AggregateError(errors,'GPU submission failed');}
        if(r.kind==='reader'){await finish(r);return Object.freeze({released:true});}
        if(r.stale||closed){await finish(r);return Object.freeze({ready:false,stale:true});}
        let readiness;
        try{
          await staging.mapAsync(1);
          try{const raw=staging.getMappedRange();require(raw.byteLength===32,'32B readiness only');
            readiness=validateExactTerrainLedger(Uint32Array.from(new Uint32Array(raw)),{count:r.key.count,epoch:r.slot.epoch,view:r.view});}
          finally{if(staging.mapState==='mapped')staging.unmap();}
          require(readiness.epoch===r.slot.epoch&&readiness.view===r.view&&readiness.initialized===r.key.count
            &&readiness.completed+readiness.pending===r.key.count&&readiness.invalid===0&&readiness.overflow===0
            &&readiness.queued<=CAPACITY&&readiness.queued<=r.key.count&&readiness.pending<=readiness.queued,'incomplete/invalid/overflow ledger');
        }catch(error){r.stale=true;await finish(r);throw error;}
        if(r.stale||closed){await finish(r);return Object.freeze({ready:false,stale:true});}
        r.readiness=readiness;r.previousEncoder=encoder;r.encoder=null;
        if(readiness.ready){await releasePin(r);if(r.stale||closed){retire(r);return Object.freeze({ready:false,stale:true});}r.phase='ready';}else r.phase='pending';
        return readiness;
      }).finally(()=>jobs.delete(job));
      r.waiter=job;jobs.add(job);job.catch(()=>{});return job;
    },
    publish(lease,context){
      live();const r=get(lease);require(r.kind==='writer','writer lease');
      if(r!==writer||r.stale||!keys.equals(r.key,capture(context)))return false;
      require(r.phase==='ready'&&r.readiness?.ready,'submitted validated fenced complete writer');
      active=r.slot;active.phase='published';writer=null;r.phase='published';return true;
    },
    discard(lease,encoder){
      require(!closed&&!lost,'closed or lost');const r=get(lease);require(['encoded','poisoned','acquired'].includes(r.phase)&&r.encoder===encoder,'unsubmitted matching encoder only');
      r.stale=true;r.phase='discarded';return finish(r);
    },
    cancel(lease){
      live();const r=get(lease);require(r.kind==='writer'&&r===writer,'current cold writer');r.stale=true;
      require(!['encoded','poisoned'].includes(r.phase),'discard unsubmitted encoder explicitly');
      if(r.phase==='waiting')return r.waiter.then(()=>undefined);
      require(['prepared','pending','ready'].includes(r.phase),'fenced writer required');return finish(r);
    },
    invalidate(){live();invalidate();},
    status(){return Object.freeze({closed,lost,epoch,writer:writer?.phase??null,published:!!active,readers:readers.size,
      submissions:jobs.size,releases:releaseJobs.size,allocatedBytes,destroyed,cleanupErrors:cleanupErrors.length,...flags});},
    dispose(){
      if(destroyed)return closing??Promise.resolve();if(closing)return closing;
      if(!lost&&[writer,...readers].filter(Boolean).some(r=>['encoded','poisoned'].includes(r.phase)))return Promise.reject(Error('Submit or discard every encoded lease before disposal'));
      closed=true;invalidate();
      const attempt=(async()=>{
        await Promise.allSettled([...jobs]);
        // A failed fence must never authorize texture/buffer overwrite/destruction.
        if(!lost)await device.queue.onSubmittedWorkDone();
        const records=[writer,...readers].filter(Boolean);
        await Promise.allSettled(records.map(r=>finish(r)));await Promise.allSettled([...releaseJobs]);
        for(const resource of [...remaining].reverse())try{resource.destroy();remaining.delete(resource);}catch(error){cleanupErrors.push(error);}
        destroyed=remaining.size===0;
        if(cleanupErrors.length)throw new AggregateError(cleanupErrors,'Physical source release failed');
      })();closing=attempt;
      attempt.catch(()=>{if(!destroyed&&closing===attempt)closing=null;});return attempt;
    }
  };
  return Object.freeze(api);
}
