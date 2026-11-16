import {createExactTerrainRootKeyCapture} from './exact-terrain-root-key.mjs';

const LIMIT=64*1024*1024,MAX_WAITING=4;
const fail=(ok,message)=>{if(!ok)throw TypeError('Exact terrain root cache: '+message);};
const object=v=>v!==null&&typeof v==='object';
const owned=(a,type)=>Object.prototype.toString.call(a)==='[object '+type+']'
  &&Object.prototype.toString.call(a.buffer)==='[object ArrayBuffer]';
const integer=(n,min,max)=>Number.isSafeInteger(n)&&!Object.is(n,-0)&&n>=min&&n<=max;
const flags=Object.freeze({terrainOnly:true,gpuCompletionProven:false,sourceAuthenticityProven:false,
  currentGenerationProven:false,firstRootCertified:false,runtimeAdmitted:false});

/** OFF CPU contract, one current view per owner; maxBytes bounds owned typed
 * payload/key bytes, not JS overhead or caller-owned copies/resources.
 * projection must come from the audited source-derived terrain/ray closure.
 * context.view is a persistent view-slot identity, NOT a fresh per-frame input
 * object. Physical source keys/generations must cover every bound field/frame.
 * afterSubmit attests caller submission; supplied validation/fence promises and
 * publication boundaries cannot prove actual GPU work or immutable bindings.
 * Lookup copies/scans bounded keys; completion copies/scans O(pixel) CPU data.
 * Future GPU integration needs leased resident resources, not per-hit readback,
 * copy/upload through this CPU reference contract.
 */
export function createExactTerrainRootCache({projection,maxBytes=16*1024*1024}={}){
  fail(integer(maxBytes,1,LIMIT),'bounded byte budget');
  const keys=createExactTerrainRootKeyCapture({projection});
  const tickets=new WeakMap(),waiting=new Set(),sourceGenerations=new WeakMap();
  let generation=0,key=null,current=null,active=null,closed=false,closing=null;
  const live=()=>fail(!closed,'disposed');
  const advance=()=>{fail(generation<Number.MAX_SAFE_INTEGER,'generation exhausted');return ++generation;};
  function snapshot(context){
    const {count,bytes}=keys.measure(context);
    // Reserve bounded temporary projection/key copies as well as retained data.
    const resident=(key?.bytes??0)+(active?.data||current?.data?key.count*5:0);
    fail(bytes*3+count*5<=maxBytes&&resident+bytes*2<=maxBytes,'key and complete terrain payload exceed byte budget');
    return keys.capture(context);
  }
  const same=keys.equals;
  function revoke(){
    if(current){current.phase='canceled';current.data=null;current=null;}
    if(active){active.data=null;active=null;}key=null;
  }
  function ticketRecord(ticket){fail(object(ticket)&&tickets.has(ticket),'known owner ticket');return tickets.get(ticket);}
  function completion(value,count){
    fail(value&&Object.keys(value).length===4&&['kind','distances','statuses','overflow'].every(k=>Object.hasOwn(value,k))
      &&value.kind==='terrain-root','terrain-root-only completion schema');
    const {distances,statuses,overflow}=value;
    fail(owned(distances,'Float32Array')&&distances.length===count&&owned(statuses,'Uint8Array')&&statuses.length===count,'exact terrain result arrays');
    fail(integer(overflow,0,Number.MAX_SAFE_INTEGER),'explicit overflow count');
    const counts={pending:0,hit:0,miss:0,invalid:0};
    for(let i=0;i<count;i++){
      const s=statuses[i],t=distances[i];fail(s<=3&&Number.isFinite(t),'finite explicit root status');
      fail(s===1?t>=0:t===-1,'nonnegative hit or explicit negative sentinel status');counts[['pending','hit','miss','invalid'][s]]++;
    }
    const complete=overflow===0&&counts.pending===0&&counts.invalid===0;
    return {counts:Object.freeze(counts),overflow,complete,data:complete?{distances:Float32Array.from(distances),statuses:Uint8Array.from(statuses)}:null};
  }
  return Object.freeze({
    projection:keys.projection,maxBytes,...flags,
    prepare(context,encoder){
      live();fail(object(encoder),'original encoder identity');const next=snapshot(context);
      const seen=sourceGenerations.get(next.source);fail(seen===undefined||next.sourceGeneration>=seen,'source generation must not rewind');
      if(!same(key,next)){
        fail(waiting.size<MAX_WAITING,'bounded unsettled submissions');advance();revoke();key=next;
        sourceGenerations.set(key.source,key.sourceGeneration);
      }
      if(active){const ticket=Object.freeze({generation,reuse:true});tickets.set(ticket,{phase:'reuse',generation});return ticket;}
      if(current){fail(current.encoder===encoder,'same pending key requires original encoder');return current.ticket;}
      fail(waiting.size<MAX_WAITING,'bounded unsettled submissions');
      const ticket=Object.freeze({generation,reuse:false}),record={ticket,generation,encoder,phase:'prepared',data:null};
      tickets.set(ticket,record);current=record;return ticket;
    },
    afterSubmit(ticket,encoder,{completion:result,validation,fence}={}){
      live();const record=ticketRecord(ticket);
      fail(record===current&&record.phase==='prepared'&&record.encoder===encoder,'prepared current ticket/original submitted encoder');
      fail(validation&&typeof validation.then==='function'&&fence&&typeof fence.then==='function','explicit validation and submitted fence promises');
      const parsed=completion(result,key.count);record.data=parsed.data;parsed.data=null;
      record.phase='waiting';record.completion=Object.freeze({counts:parsed.counts,overflow:parsed.overflow,complete:parsed.complete});
      const job=Promise.allSettled([validation,fence]).then(results=>{
        const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
        if(results[0].status==='fulfilled'&&results[0].value!==null&&results[0].value!==undefined)errors.push(results[0].value);
        if(results[1].status==='fulfilled'&&results[1].value!==undefined)errors.push(Error('Submitted fence must resolve undefined'));
        if(errors.length){record.data=null;if(current===record){record.phase='failed';current=null;}throw new AggregateError(errors,'Terrain submission/validation/fence failed');}
        if(closed||record!==current||record.generation!==generation){record.data=null;return Object.freeze({ready:false,stale:true});}
        if(!record.completion.complete){record.phase='incomplete';current=null;return Object.freeze({ready:false,stale:false,...record.completion});}
        record.phase='ready';return Object.freeze({ready:true,stale:false,...record.completion});
      }).finally(()=>waiting.delete(job));
      waiting.add(job);job.catch(()=>{});return job;
    },
    // Caller invokes only at a real frame boundary, after actual submit/fence.
    publish(ticket){
      live();const record=ticketRecord(ticket);
      if(record!==current||record.generation!==generation)return false;
      fail(record.phase==='ready'&&record.data,'completed validated fenced publication required');
      const box={data:record.data};record.data=null;record.phase='published';current=null;active=box;
      const metadata=Object.freeze({generation,sourceGeneration:key.sourceGeneration,width:key.width,height:key.height,
        viewport:Object.freeze(key.viewport.slice()),eye:key.eye,count:key.count,...flags});
      box.snapshot=Object.freeze({...metadata,sample(index){
        fail(!closed&&active===box&&box.data,'stale terrain snapshot');fail(integer(index,0,metadata.count-1),'sample index');
        return Object.freeze({status:box.data.statuses[index]===1?'hit':'miss',distance:box.data.distances[index]});
      }});
      return true;
    },
    acquire(context){live();const candidate=snapshot(context);return same(key,candidate)&&active?active.snapshot:null;},
    cancel(ticket){
      live();const record=ticketRecord(ticket);
      if(record.generation!==generation||record!==current)return false;
      advance();revoke();return true;
    },
    invalidate(){live();advance();revoke();},
    status(){return Object.freeze({closed,generation,state:closed?'disposed':active?'published':current?.phase??'empty',waitingSubmissions:waiting.size,
      ownedBytes:(key?.bytes??0)+(active?.data||current?.data?key.count*5:0),reservedBytes:key?key.bytes*3+key.count*5:0,maxBytes,...flags});},
    dispose(){
      if(closing)return closing;closed=true;revoke();
      closing=Promise.allSettled([...waiting]).then(results=>{const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
        if(errors.length)throw new AggregateError(errors,'Terrain cache disposal observed failed submissions');});
      closing.catch(()=>{});return closing;
    }
  });
}
