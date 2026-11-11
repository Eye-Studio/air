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
