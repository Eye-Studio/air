import assert from 'node:assert/strict';

/** Single-use QA owner. Caller submits ONE ordered encoder after encodeReadback.
 * afterSubmit declares actual submission; never call it before queue.submit.
 * Discarded/failed encoders require dispose({discardUnsubmitted:true}).
 */
export function createAtmosphereStageTiming({device,constants}={}){
  assert.ok(device?.features?.has('timestamp-query'),'Enabled timestamp-query required');
  const U=constants?.GPUBufferUsage,M=constants?.GPUMapMode;
  for(const key of ['QUERY_RESOLVE','COPY_SRC','COPY_DST','MAP_READ'])assert.ok(Number.isSafeInteger(U?.[key])&&U[key]>0,key);
  assert.ok(Number.isSafeInteger(M?.READ)&&M.READ>0);
  assert.equal(typeof device.queue?.onSubmittedWorkDone,'function');
  const resources=[],errors=[];let state='idle',encoder,validation,pending,fence,scope=false,disposal;
  let querySet,resolveBuffer,readback;
  const own=x=>(resources.push(x),x);
  const uncaptured=e=>errors.push('GPU: '+e.error.message);
  device.addEventListener?.('uncapturederror',uncaptured);
  function closeScope(){if(scope){scope=false;validation=Promise.resolve(device.popErrorScope());validation.catch(()=>{});}}
  function destroy(){
    for(const resource of resources.slice().reverse()){
      if(resource===readback&&resource.mapState!=='unmapped')resource.unmap();
      resource.destroy();
    }
    device.removeEventListener?.('uncapturederror',uncaptured);state='disposed';
  }
  try{
    querySet=own(device.createQuerySet({label:'qa-atmosphere-stage-times',type:'timestamp',count:4}));
    resolveBuffer=own(device.createBuffer({size:32,usage:U.QUERY_RESOLVE|U.COPY_SRC}));
    readback=own(device.createBuffer({size:32,usage:U.COPY_DST|U.MAP_READ}));
    device.queue.writeBuffer(readback,0,new Uint8Array(32).fill(255));
  }catch(error){destroy();throw error;}
  function boundary(target,index){
    const pass=target.beginComputePass({label:'qa-atmosphere-stage-boundary-'+index,
      timestampWrites:{querySet,...(index===2?{beginningOfPassWriteIndex:2}:{endOfPassWriteIndex:3})}});
    pass.end();
  }
  return {
    beginValidation(){
      assert.equal(state,'idle');assert.equal(scope,false);
      device.pushErrorScope('validation');scope=true;
    },
    discardEncoding(){assert.ok(!pending);closeScope();state='failed';},
    canonicalDescriptor(descriptor){
      assert.equal(state,'idle');assert.ok(descriptor&&typeof descriptor==='object');
      assert.ok(!('timestampWrites' in descriptor),'Existing timestamps prohibited');
      assert.equal(scope,true,'Open timing scope outside comparison owner');state='canonical';
      return {...descriptor,timestampWrites:{querySet,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}};
    },
    beginCandidate(target){
      assert.equal(state,'canonical');assert.ok(target?.beginComputePass);encoder=target;state='encoding';
      try{boundary(target,2);state='candidate';}catch(error){state='failed';throw error;}
    },
    endCandidate(target){
      assert.equal(state,'candidate');assert.strictEqual(target,encoder);state='encoding';
      try{boundary(target,3);state='ended';}catch(error){state='failed';throw error;}
    },
    encodeReadback(target){
      assert.equal(state,'ended');assert.strictEqual(target,encoder);state='encoding';
      try{
        target.resolveQuerySet(querySet,0,4,resolveBuffer,0);
        target.copyBufferToBuffer(resolveBuffer,0,readback,0,32);state='encoded';
      }catch(error){state='failed';throw error;}finally{closeScope();}
    },
    afterSubmit(){
      assert.equal(state,'encoded','Call once after actual ordered submission');state='mapping';
      fence=Promise.resolve(device.queue.onSubmittedWorkDone());fence.catch(()=>{});
      pending=(async()=>{
        let timer,rawTimestamps=null;
        const report={timestampUnit:'nanoseconds',queryCount:4,bytes:32,
          scope:'Single-frame component comparison, fixed canonical-then-candidate order; NOT FPS, P95 or performance acceptance',
          includes:'Candidate encoded tile/header/counter copies and empty boundary-pass overhead',
          excludes:'queue.writeBuffer arm uploads, CPU/browser work, compilation and timestamp readback copies'};
        try{
          const work=Promise.all([fence,readback.mapAsync(M.READ),validation]);
          const waits=[work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timestamp map/fence/validation exceeded 15 seconds')),15000);})];
          if(device.lost)waits.push(device.lost.then(info=>{throw Error('Device lost: '+info.message);}));
          const [,,error]=await Promise.race(waits);if(error)throw Error('Timestamp validation: '+error.message);
          assert.deepEqual(errors,[]);
          rawTimestamps=Buffer.from(readback.getMappedRange().slice(0));assert.equal(rawTimestamps.length,32);
          const t=Array.from({length:4},(_,i)=>rawTimestamps.readBigUInt64LE(i*8));
          assert.ok(t.every(x=>x!==0xffffffffffffffffn),'Timestamp poison not overwritten');
          assert.ok(t[0]<t[1]&&t[1]<=t[2]&&t[2]<t[3],'Ordered positive intervals required; quantized zero durations reject without retry');
          const a=t[1]-t[0],b=t[3]-t[2];
          assert.ok(a<=BigInt(Number.MAX_SAFE_INTEGER)&&b<=BigInt(Number.MAX_SAFE_INTEGER));
          Object.assign(report,{canonicalMs:Number(a)/1e6,candidateMs:Number(b)/1e6,
            timestampsNs:t.map(String),passed:true});
          state='complete';return {report,rawTimestamps};
        }catch(error){state='failed-submitted';report.passed=false;report.errors=[...errors,String(error)];
          error.capture={report,rawTimestamps};throw error;
        }finally{clearTimeout(timer);if(readback.mapState!=='unmapped')readback.unmap();}
      })();pending.catch(()=>{});return pending;
    },
    async dispose({discardUnsubmitted=false}={}){
      if(state==='disposed')return;
      if(disposal)return disposal;
      if(!pending&&state!=='idle')assert.equal(discardUnsubmitted,true,'Discard referenced encoder before disposal');
      disposal=(async()=>{
        if(pending){await pending.catch(()=>{});await fence.catch(()=>{});}
        closeScope();if(validation)await validation.catch(()=>{});destroy();
      })();
      return disposal;
    },
    getStatus(){return {state,resources:resources.length,errors:[...errors]};},
  };
}
