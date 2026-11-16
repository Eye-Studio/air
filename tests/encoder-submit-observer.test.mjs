import test from 'node:test';
import assert from 'node:assert/strict';
import {createEncoderSubmitObserver} from '../tools/helpers/encoder-submit-observer.mjs';
test('finish is not submission; only exact successfully submitted command buffers mark their encoder',()=>{
  const queue={submit(list){assert.equal(this,queue);assert.equal(list.length,1);}},device={queue,createCommandEncoder(){
    const encoder={finish(){assert.equal(this,encoder);return {};}};return encoder;
  }};
  const observer=createEncoderSubmitObserver(),wrapped=observer.wrap(device);assert.equal(observer.wrap(device),wrapped);
  const encoder=wrapped.createCommandEncoder(),other=wrapped.createCommandEncoder(),buffer=encoder.finish();
  assert.equal(observer.wasSubmitted(encoder),false);wrapped.queue.submit([{}]);assert.equal(observer.wasSubmitted(encoder),false);
  wrapped.queue.submit([buffer]);assert.equal(observer.wasSubmitted(encoder),true);assert.equal(observer.wasSubmitted(other),false);
});
test('failed submission does not authorize submitted cleanup; successful marker survives later host error',()=>{
  let fail=true;const device={queue:{submit(){if(fail)throw Error('submit failed');}},createCommandEncoder:()=>({finish:()=>({})})};
  const observer=createEncoderSubmitObserver(),wrapped=observer.wrap(device),encoder=wrapped.createCommandEncoder(),buffer=encoder.finish();
  assert.throws(()=>wrapped.queue.submit([buffer]));assert.equal(observer.wasSubmitted(encoder),false);
  fail=false;wrapped.queue.submit([buffer]);try{throw Error('post-submit host callback');}catch{}
  assert.equal(observer.wasSubmitted(encoder),true);
});

test('timing and profiling encoder proxies retain the observed submission identity',()=>{
  const device={queue:{submit(){}},createCommandEncoder:()=>({finish:()=>({})})};
  const observer=createEncoderSubmitObserver(),wrapped=observer.wrap(device),encoder=wrapped.createCommandEncoder();
  const timing=new Proxy(encoder,{get(target,key){const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}});
  assert.equal(observer.wasSubmitted(timing),false);wrapped.queue.submit([timing.finish()]);
  assert.equal(observer.wasSubmitted(timing),true);assert.equal(observer.wasSubmitted(encoder),true);
});
