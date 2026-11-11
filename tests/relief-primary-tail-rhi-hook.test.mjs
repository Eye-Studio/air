import test from 'node:test';
import assert from 'node:assert/strict';
import {createReliefPrimaryTailRhiHook,encodeReliefPrimaryTail} from '../tools/helpers/relief-primary-tail-rhi-hook.mjs';

test('constant queue length prepares indirect args once and preserves all31 bounded advances before finish',()=>{
  const calls=[],indirect={},stages=Object.fromEntries(['prepare','advance','finish'].map(k=>[k,{pipeline:k}]));
  const encoder={beginComputePass(){return{setPipeline(p){calls.push(p);},setBindGroup(){},
    dispatchWorkgroups(n){assert.equal(n,1);calls.push('direct');},dispatchWorkgroupsIndirect(b,o){assert.equal(b,indirect);assert.equal(o,0);calls.push('indirect');},end(){calls.push('end');}};}};
  encodeReliefPrimaryTail(encoder,stages,{prepare:[],advance:[],finish:[]},indirect);
  assert.deepEqual(calls,['prepare','direct','advance',...Array(31).fill('indirect'),'finish','indirect','end']);
});

test('diagnostic encoder scopes three timestamp pairs and resolves all48 raw bytes after finish',()=>{
  const calls=[],querySet={},resolve={},read={},dispatch={};
  const stages=Object.fromEntries(['prepare','advance','finish'].map(k=>[k,{pipeline:k}]));
  const encoder={beginComputePass(d){calls.push(d);return{setPipeline(p){calls.push(p);},setBindGroup(){},
    dispatchWorkgroups(){calls.push('direct');},dispatchWorkgroupsIndirect(){calls.push('indirect');},end(){calls.push('end');}};},
    resolveQuerySet(...args){assert.deepEqual(args,[querySet,0,6,resolve,0]);calls.push('resolve');},
    copyBufferToBuffer(...args){assert.deepEqual(args,[resolve,0,read,0,48]);calls.push('copy');}};
  encodeReliefPrimaryTail(encoder,stages,{prepare:[],advance:[],finish:[]},dispatch,{querySet,resolve,read});
  const descriptors=calls.filter(x=>x?.timestampWrites);
  assert.deepEqual(descriptors.map(d=>[d.timestampWrites.beginningOfPassWriteIndex,d.timestampWrites.endOfPassWriteIndex]),[[0,1],[2,3],[4,5]]);
  for(const d of descriptors)assert.equal(d.timestampWrites.querySet,querySet);
  assert.equal(calls.filter(x=>x==='indirect').length,32);assert.deepEqual(calls.slice(-3),['end','resolve','copy']);
});

test('QA tail header resets immediately before primary, not on unrelated encoder creation',()=>{
  const previous=globalThis.GPUBufferUsage;globalThis.GPUBufferUsage={STORAGE:1,COPY_DST:2,COPY_SRC:4,INDIRECT:8,UNIFORM:16};
  const calls=[],buffers=[];
  const device={queue:{writeBuffer(){}},createBuffer(d){const b={d,destroy(){calls.push('destroy');}};buffers.push(b);return b;},
    createCommandEncoder(){
      return{
        clearBuffer(b,o,n){assert.equal(b,buffers[0]);assert.equal(o,0);assert.equal(n,16);calls.push('clear');},
        beginComputePass(d){calls.push(d.label);return{end(){calls.push('end');}};},
      };
    },
  };
  try{
    const hook=createReliefPrimaryTailRhiHook({device,selector:()=>null,contracts:()=>null,save(){}});
    const create=hook.intercept('createCommandEncoder'),e=create();assert.deepEqual(calls,[]);
    e.beginComputePass({label:'post'}).end();assert.deepEqual(calls,['post','end']);
    e.beginComputePass({label:'pro-trace'}).end();assert.deepEqual(calls,['post','end','clear','pro-trace','end']);
    create();assert.equal(calls.filter(c=>c==='clear').length,1);
    assert.throws(()=>hook.setReference(true));assert.throws(()=>hook.setReference('yes'));hook.setReference(false);
    hook.dispose();assert.equal(calls.filter(c=>c==='destroy').length,3);
  }finally{if(previous===undefined)delete globalThis.GPUBufferUsage;else globalThis.GPUBufferUsage=previous;}
});
