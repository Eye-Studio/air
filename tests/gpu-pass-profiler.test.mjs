import test from 'node:test';
import assert from 'node:assert/strict';
import {createGpuPassProfiler} from './gpu-pass-profiler.mjs';

const usage={QUERY_RESOLVE:512,COPY_SRC:4,COPY_DST:8,MAP_READ:1};
function fixture(){
  const calls=[],resources=[];const values=new BigUint64Array([1000000n,2500000n,8000000n,9000000n]);
  const device={features:new Set(['timestamp-query']),queue:{submit(){calls.push('submit');},async onSubmittedWorkDone(){calls.push('fence');}},
    createQuerySet(descriptor){calls.push(descriptor);const q={destroy(){calls.push('destroy-query');}};resources.push(q);return q;},
    createBuffer(descriptor){calls.push(descriptor);const b={async mapAsync(){calls.push('map');},getMappedRange(){return values.buffer;},unmap(){calls.push('unmap');},destroy(){calls.push('destroy-buffer');}};resources.push(b);return b;},
    createCommandEncoder(){return {beginComputePass(d){calls.push(d);return {end(){}};},beginRenderPass(d){calls.push(d);return {end(){}};},
      resolveQuerySet(...args){calls.push(['resolve',...args]);},copyBufferToBuffer(...args){calls.push(['copy',...args]);},finish(){return {};}};}};
  return {device,calls,resources};
}
test('profiler measures named passes with aligned resolve and fence-owned lifetime',async()=>{
  const f=fixture(),p=createGpuPassProfiler(f.device,{maxPasses:2,usage,mapRead:1});
  const e=p.device.createCommandEncoder({label:'solver'});e.beginComputePass({label:'unmeasured'}).end();
  assert.equal(f.calls.at(-1).timestampWrites,undefined);
  p.begin();e.beginComputePass({label:'physics'}).end();e.beginRenderPass({label:'film'}).end();
  assert.deepEqual(f.calls.at(-1).timestampWrites,{querySet:f.resources[0],beginningOfPassWriteIndex:2,endOfPassWriteIndex:3});
  assert.throws(()=>p.begin(),/busy/);
  const measured=await p.finish();assert.deepEqual(measured,{totalMs:2.5,passes:[{label:'physics',ms:1.5},{label:'film',ms:1}]});
  assert.equal(f.calls.find(v=>Array.isArray(v)&&v[0]==='resolve').at(-1),0);
  await p.dispose();assert.ok(f.calls.indexOf('fence')<f.calls.indexOf('destroy-query'));
  assert.throws(()=>p.begin(),/disposed/);
});
test('profiling rejects capacity overflow and existing timestamp ownership',async()=>{
  const f=fixture(),p=createGpuPassProfiler(f.device,{maxPasses:1,usage,mapRead:1});p.begin();
  const e=p.device.createCommandEncoder();assert.throws(()=>e.beginComputePass({timestampWrites:{}}),/already/);
  e.beginComputePass({}).end();assert.throws(()=>e.beginComputePass({}),/capacity/);
  await p.finish();await p.dispose();
  assert.throws(()=>createGpuPassProfiler(f.device,{maxPasses:0,usage}),/capacity/);
  f.device.features.clear();assert.throws(()=>createGpuPassProfiler(f.device,{usage}),/not enabled/);
});
