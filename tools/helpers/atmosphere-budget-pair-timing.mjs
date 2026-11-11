import assert from 'node:assert/strict';

const ORDER = Object.freeze(['A','B','B','A','A','B']);
const QUERIES = 48, BYTES = 384;

/** Single-use QA capture. Caller owns submission and immutable scene/private groups.
 * Call afterSubmit only AFTER queue.submit. An encoded-but-discarded command
 * encoder requires dispose({discardUnsubmitted:true}); never submit it afterward.
 */
export function create({device,constants}) {
  assert.ok(device?.features?.has('timestamp-query'),'Enabled timestamp-query required');
  assert.equal(typeof device.queue?.writeBuffer,'function','Independent readback poison required');
  const U=constants?.GPUBufferUsage, M=constants?.GPUMapMode;
  for(const key of ['QUERY_RESOLVE','COPY_SRC','COPY_DST','MAP_READ'])assert.ok(Number.isSafeInteger(U?.[key])&&U[key]>0,key);
  assert.ok(Number.isSafeInteger(M?.READ)&&M.READ>0,'GPUMapMode.READ required');
  const resources=[],errors=[],rows=[];
  let state='idle',validation=null,pending=null,report=null,closing=false,destroyed=0;
  let querySet,resolveBuffer,readback;
  const own=value=>(resources.push(value),value);
  function cleanup() {
    if(closing)return;
    closing=true;
    for(const resource of resources.slice().reverse()) {
      try {if(resource===readback&&resource.mapState!=='unmapped')resource.unmap();resource.destroy();destroyed++;}
      catch(error){errors.push('cleanup: '+String(error));}
    }
    device.removeEventListener?.('uncapturederror',uncaptured);
    state='closed';
  }
  function uncaptured(event){errors.push('GPU: '+event.error.message);}
  device.addEventListener?.('uncapturederror',uncaptured);
  try {
    querySet=own(device.createQuerySet({label:'qa-atmosphere-budget-ABBAAB',type:'timestamp',count:QUERIES}));
    resolveBuffer=own(device.createBuffer({label:'qa-atmosphere-budget-timestamp-resolve',size:BYTES,usage:U.QUERY_RESOLVE|U.COPY_SRC}));
    readback=own(device.createBuffer({label:'qa-atmosphere-budget-timestamp-readback',size:BYTES,usage:U.COPY_DST|U.MAP_READ}));
    device.queue.writeBuffer(readback,0,new Uint8Array(BYTES).fill(255));
  } catch(error){cleanup();throw error;}

  return {
    encode({encoder,canonicalPipeline,candidatePipeline,sceneBindGroup,canonicalBufferGroup,candidateBufferGroup,width,height,dispatchesPerPass=1}) {
      assert.equal(state,'idle','Exactly one encode per timing owner');
      for(const value of [width,height])assert.ok(Number.isSafeInteger(value)&&value>0&&value<=device.limits.maxTextureDimension2D,'Bounded positive dimensions');
      assert.ok(width*height<=1000000,'Bounded QA pixel count');
      assert.ok(Number.isSafeInteger(dispatchesPerPass)&&dispatchesPerPass>=1&&dispatchesPerPass<=64,'Bounded dispatch aggregation');
      const x=Math.ceil(width/8),y=Math.ceil(height/8);
      assert.ok(x<=device.limits.maxComputeWorkgroupsPerDimension&&y<=device.limits.maxComputeWorkgroupsPerDimension);
      assert.ok(encoder&&canonicalPipeline&&candidatePipeline&&sceneBindGroup&&canonicalBufferGroup&&candidateBufferGroup,'Complete capture inputs');
      assert.notStrictEqual(canonicalBufferGroup,candidateBufferGroup,'Separate private role groups required');
      // The input objects are captured once. Their underlying buffers/textures
      // must not be mutated until submission completes; identity cannot prove it.
      const roles={A:{pipeline:canonicalPipeline,group:canonicalBufferGroup,name:'canonical'},
        B:{pipeline:candidatePipeline,group:candidateBufferGroup,name:'candidate'}};
      report={method:'ABBAAB; six cohorts, four timestamp intervals each',order:[...ORDER],dispatchesPerPass,
        width,height,queryCount:QUERIES,bytes:BYTES,timestampUnit:'nanoseconds',
        scope:'Component timestamps with caller-supplied immutable inputs/private role groups; not full-frame or image acceptance'};
      state='encoded';device.pushErrorScope('validation');
      try {
        for(const [cohort,role] of ORDER.entries())for(let sample=0;sample<4;sample++) {
          const index=rows.length,config=roles[role];
          const pass=encoder.beginComputePass({label:`qa-atmosphere-budget-${cohort}-${role}-${sample}`,
            timestampWrites:{querySet,beginningOfPassWriteIndex:index*2,endOfPassWriteIndex:index*2+1}});
          try {
            pass.setPipeline(config.pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,config.group);
            for(let dispatch=0;dispatch<dispatchesPerPass;dispatch++)pass.dispatchWorkgroups(x,y);
          } finally {pass.end();}
          rows.push({cohort,role:config.name,sample,beginQuery:index*2,endQuery:index*2+1});
        }
        encoder.resolveQuerySet(querySet,0,QUERIES,resolveBuffer,0);
        encoder.copyBufferToBuffer(resolveBuffer,0,readback,0,BYTES);
      } catch(error) {
        state='encode-failed';errors.push('encode: '+String(error));throw error;
      } finally {
        validation=Promise.resolve(device.popErrorScope());validation.catch(()=>{});
      }
    },
    afterSubmit() {
      assert.equal(state,'encoded','Call once after actual submission of a successful encode');
      state='mapping';
      pending=(async()=>{
        let timer,rawTimestamps=null;
        try {
          const work=Promise.all([readback.mapAsync(M.READ),validation]);
          const waits=[work,new Promise((_,reject)=>{
            timer=setTimeout(()=>reject(Error('Timestamp map/validation exceeded 15 seconds')),15000);
          })];
          if(device.lost)waits.push(device.lost.then(info=>{throw Error('Device lost: '+info.message);}));
          const [,validationError]=await Promise.race(waits);
          if(validationError)throw Error('Timestamp validation: '+validationError.message);
          assert.deepEqual(errors,[],'No GPU errors during capture');
          const raw=Buffer.from(readback.getMappedRange().slice(0));
          assert.equal(raw.length,BYTES);
          rawTimestamps=raw;
          const timestamps=Array.from({length:QUERIES},(_,i)=>raw.readBigUInt64LE(i*8));
          assert.ok(timestamps.every(value=>value!==0xffffffffffffffffn),'Timestamp readback poison must be overwritten');
          const samples=rows.map(row=>{
            const begin=timestamps[row.beginQuery],end=timestamps[row.endQuery],duration=end-begin;
            assert.ok(end>begin&&duration<=BigInt(Number.MAX_SAFE_INTEGER),'Positive, safely representable timestamp duration required for usable timing');
            return {...row,beginNs:begin.toString(),endNs:end.toString(),durationNs:Number(duration)};
          });
          report={...report,samples,
            canonicalNs:samples.filter(s=>s.role==='canonical').map(s=>s.durationNs),
            candidateNs:samples.filter(s=>s.role==='candidate').map(s=>s.durationNs)};
        } catch(error){errors.push(String(error));}
        finally {clearTimeout(timer);cleanup();}
        report={...report,passed:errors.length===0,errors:[...errors],resourcesClosed:destroyed===resources.length,resourcesDestroyed:destroyed};
        const result={report,rawTimestamps};
        if(errors.length){const error=Error(errors.join('\n'));error.capture=result;throw error;}
        return result;
      })();
      // A caller may choose to await dispose first; never leave a hidden rejection.
      pending.catch(()=>{});
      return pending;
    },
    async dispose({discardUnsubmitted=false}={}) {
      if(pending){await pending.catch(()=>{});return;}
      if(state==='encoded'||state==='encode-failed')assert.equal(discardUnsubmitted,true,'Discard the referenced encoder before disposing unsubmitted resources');
      cleanup();
    },
    getStatus(){return {state,passes:rows.length,resources:resources.length,resourcesClosed:destroyed===resources.length,errors:[...errors]};},
  };
}
