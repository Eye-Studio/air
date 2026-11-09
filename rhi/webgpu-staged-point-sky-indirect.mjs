import {buildPointSkyQueryGraph} from '../shaders/webgpu/point-sky-query-graph.mjs';
import {createWebGPUPointSkyProducer} from './webgpu-point-sky-producer.mjs';
import {createWebGPUIndirectContinuation} from './webgpu-indirect-continuation.mjs';
import {makePointSkyDomainInput} from '../engine/render/point-sky-domain-input.mjs';

/** Explicit same-encoder producer -> tiled consumer. Trusted packInput owns
 * spatial/physical admission; a rejected domain keeps the exact transport.
 * No scene activation, implicit compilation, or geometry-free visibility. */
export function createWebGPUStagedPointSkyIndirect({device,canonical,selector,sceneLayoutDescriptor,
  indirectLayoutDescriptor,bodyRadius,compile,packInput,maxFrames=3,maxGeometry=2,maxTiles=4096}={}){
  if(typeof packInput!=='function')throw TypeError('Trusted point-sky admission policy required');
  const graph=buildPointSkyQueryGraph({canonical,selector,sceneLayout:sceneLayoutDescriptor});
  const producer=createWebGPUPointSkyProducer({device,graph,selector,compile,maxFrames,maxGeometry});
  const consumer=createWebGPUIndirectContinuation({device,canonical,selector,sceneLayoutDescriptor,
    indirectLayoutDescriptor,bodyRadius,compile,maxFrames,maxTiles});
  const pending=new Set(),poisoned=new WeakSet(),submitted=new WeakSet(),completions=new WeakMap();
  let closed=false,lost=false,failure=null,preparing=null,disposal=null,fieldFrames=0,exactFrames=0;
  device.lost.then(()=>{lost=true;});
  const assertOpen=()=>{if(closed||lost)throw Error('Staged point-sky controller closed or lost');};
  const prepare=()=>{
    if(closed||lost)return Promise.reject(Error('Staged point-sky controller closed or lost'));
    if(!preparing)preparing=(async()=>{await producer.prepare();assertOpen();await consumer.prepare();assertOpen();})()
      .catch(error=>{failure=error;throw error;});
    preparing.catch(()=>{});return preparing;
  };
  return Object.freeze({prepare,
    encode(input){
      assertOpen();if(failure||!producer.status().ready||!consumer.status().ready)return false;
      const {encoder}=input;
      if(!encoder||poisoned.has(encoder)||submitted.has(encoder))throw Error('Fresh staged point-sky encoder required');
      const owned={...input,uniforms:input.uniforms instanceof Float32Array?input.uniforms.slice():input.uniforms,
        renderOrigin:Array.isArray(input.renderOrigin)?[...input.renderOrigin]:input.renderOrigin};
      const data=makePointSkyDomainInput({descriptor:owned.descriptor,uniforms:owned.uniforms,
        renderOrigin:owned.renderOrigin,maxDistance:owned.maxDistance,bodyRadius,packInput});
      const already=pending.has(encoder);pending.add(encoder);let field=null;
      try{
        if(data)field=producer.encode({encoder,frame:data.frame,config:data.config,renderOrigin:new Float64Array(data.origin),
          resolution:[64,32],terrain:input.geometry?.terrain,relief:input.geometry?.relief});
        const accepted=consumer.encode({...owned,uniforms:data?.frame??owned.uniforms,renderOrigin:data?.origin??owned.renderOrigin,
          sky:field?{texture:field.texture,view:field.view,domain:data.domain}:null});
        if(!accepted){
          if(field)throw Error('Discard partially encoded sky producer: indirect capacity unavailable');
          if(!already)pending.delete(encoder);return false;
        }
        if(field)fieldFrames++;else exactFrames++;return true;
      }catch(error){poisoned.add(encoder);throw error;}
    },
    afterSubmit(encoder){
      if(poisoned.has(encoder))throw Error('Discard failed staged point-sky encoder');
      const previous=completions.get(encoder);if(previous)return previous;
      if(!pending.has(encoder))return Promise.resolve();
      pending.delete(encoder);submitted.add(encoder);
      const jobs=[];for(const owner of [producer,consumer])try{jobs.push(owner.afterSubmit(encoder));}catch(error){jobs.push(Promise.reject(error));}
      const done=Promise.allSettled(jobs).then(results=>{const bad=results.find(r=>r.status==='rejected');if(bad){failure=bad.reason;throw bad.reason;}});
      completions.set(encoder,done);done.catch(()=>{});return done;
    },
    discard(encoder){
      if(!encoder)return;if(submitted.has(encoder))throw Error('Submitted staged sky work cannot discard');
      poisoned.add(encoder);pending.delete(encoder);
      const errors=[];for(const owner of [producer,consumer])try{owner.discard(encoder);}catch(error){errors.push(error);}
      if(errors.length)throw new AggregateError(errors,'Staged sky discard failed');
    },
    status(){return {ready:!closed&&!lost&&!failure&&producer.status().ready&&consumer.status().ready,
      closed,lost,failure,fieldFrames,exactFrames,pendingEncoders:pending.size,producer:producer.status(),consumer:consumer.status()};},
    dispose(){
      if(pending.size)return Promise.reject(Error('Submit or discard staged sky encoders before disposal'));
      if(disposal)return disposal;closed=true;
      disposal=Promise.allSettled([producer.dispose(),consumer.dispose()]).then(results=>{
        const bad=results.find(r=>r.status==='rejected');if(bad)throw bad.reason;});disposal.catch(()=>{});return disposal;
    },
  });
}
