import {createSolarCycleLifecycle} from '../engine/render/solar-cycle-lifecycle.mjs';
import {createGpuBufferRetirement} from './gpu-buffer-retirement.mjs';

/** OFF per-view FP32 history. Caller encodes the transport pass and owns queue
 * submission/validation. Validation resolves null/undefined on success, or
 * resolves an error/rejects on failure. Publication waits for validation and fence.
 * Discarded encoders must never subsequently be submitted.
 */
export function createSolarCycleHistory(device,{width,height,maxBytes=64*1024**2,packed=false}={}) {
  const pixels=width*height,bytes=pixels*16;
  if(typeof packed!=='boolean'||!Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1
    ||!Number.isSafeInteger(bytes)||!Number.isSafeInteger(maxBytes)||maxBytes<1
    ||bytes*2+16>maxBytes||bytes*(packed?2:1)>(device.limits?.maxStorageBufferBindingSize??0)
    ||bytes*(packed?2:1)>(device.limits?.maxBufferSize??0)) throw RangeError('Bounded solar history dimensions required');
  const retirement=createGpuBufferRetirement(device),cycle=createSolarCycleLifecycle();
  const layout=device.createBindGroupLayout({label:'solar-cycle-history',entries:[
    {binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
    {binding:1,visibility:4,buffer:{type:packed?'storage':'read-only-storage',minBindingSize:bytes*(packed?2:1)}},
    ...(!packed?[{binding:2,visibility:4,buffer:{type:'storage',minBindingSize:bytes}}]:[]),
  ]});
  const allocated=[];
  const allocate=descriptor=>{const buffer=device.createBuffer(descriptor);allocated.push(buffer);return retirement.own(buffer);};
  let previous,next,uniforms;
  try {
    previous=allocate({label:'solar-cycle-previous',size:bytes*(packed?2:1),usage:128|4|8});
    next=packed?previous:allocate({label:'solar-cycle-next',size:bytes,usage:128|4|8});
    uniforms=allocate({label:'solar-cycle-frame',size:16,usage:64|8});
  } catch(error) {
    // These resources have never been encoded or submitted.
    allocated.forEach(buffer=>buffer.destroy());throw error;
  }
  const buffers=[previous,next];
  let index=0,pending=null,waiting=false,failure=null,lost=false;
  device.lost?.then(info=>{
    lost=true;failure=Error('Solar history device lost: '+(info?.message??''));
    allocated.forEach(buffer=>buffer.destroy());
  });
  const live=()=>{retirement.assertLive();if(failure)throw Error('Solar history submission failed',{cause:failure});};
  const match=encoder=>{if(!pending||pending.encoder!==encoder)throw Error('Solar history encoder mismatch');};
  return {
    layout,width,height,bytes:bytes*2+16,
    encode(encoder,fingerprint,encodePass) {
      live();
      if(pending||waiting)throw Error('Submit/discard and finish prior solar history');
      if(!encoder||typeof encodePass!=='function')throw TypeError('Solar history encoder and callback required');
      const token=cycle.prepare(fingerprint);
      pending={encoder,token};
      const bindGroup=device.createBindGroup({layout,entries:[
        {binding:0,resource:{buffer:uniforms,size:16}},
        {binding:1,resource:{buffer:buffers[index],size:bytes*(packed?2:1)}},
        ...(!packed?[{binding:2,resource:{buffer:buffers[1-index],size:bytes}}]:[]),
      ]});
      device.queue.writeBuffer(uniforms,0,new Uint32Array([token.phase+(packed?index*65536:0),Number(token.reset),Number(token.reuse),width]));
      encodePass({bindGroup,token,previous:buffers[index],next:buffers[1-index],
        previousOffset:packed?index*bytes:0,nextOffset:packed?(1-index)*bytes:0});
      return token;
    },
    afterSubmit(encoder,validation) {
      live();match(encoder);
      if(!validation||typeof validation.then!=='function')throw TypeError('Explicit GPU validation promise required');
      const submitted=pending;pending=null;waiting=true;
      // popErrorScope resolves to GPUError on failure, rather than rejecting.
      const checkedValidation=Promise.resolve(validation).then(error=>{
        if(error!==null&&error!==undefined)throw error;
      });
      const completion=retirement.completion(checkedValidation).then(()=>{
        if(lost)throw failure;
        cycle.commit(submitted.token);index=1-index;
      }).catch(error=>{
        cycle.discard(submitted.token);cycle.invalidate();failure=error;throw error;
      }).finally(()=>{waiting=false;});
      completion.catch(()=>{});return completion;
    },
    discard(encoder) {match(encoder);cycle.discard(pending.token);pending=null;},
    invalidate() {live();if(pending||waiting)throw Error('Finish solar history before invalidation');cycle.invalidate();},
    dispose() {
      if(pending||waiting)return Promise.reject(Error('Finish solar history before disposal'));
      cycle.dispose();return lost?Promise.resolve():retirement.dispose();
    },
  };
}
