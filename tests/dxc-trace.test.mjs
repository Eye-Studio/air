import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeDxcTrace} from '../tools/analyze-dxc-trace.mjs';
const event=(name,ts,dur,detail,tid=0)=>({name,ph:'X',pid:1,tid,ts,dur,args:{detail}});
const encode=events=>Buffer.from(JSON.stringify({traceEvents:events}));
test('attributes passes only to containing same-thread functions without adding totals',()=>{
  const result=analyzeDxcTrace(encode([event('Compile',0,100),event('Total Compile',0,100,'',1),
    event('OptFunction',10,80,'entry'),event('OptFunction',20,20,'inner'),
    event('RunFunctionPass',25,10,'GVN'),event('RunFunctionPass',60,20,'Jump'),
    event('RunFunctionPass',25,10,'Other',2)]));
  assert.equal(result.compileMicroseconds,100);
  assert.deepEqual(result.topFunctionPasses.map(e=>e.function),['entry','inner',null]);
});
test('rejects incomplete roots, nonfinite intervals and invalid UTF8',()=>{
  assert.throws(()=>analyzeDxcTrace(encode([])),/One Compile/);
  assert.throws(()=>analyzeDxcTrace(encode([event('Compile',0,-1)])),/Invalid/);
  assert.throws(()=>analyzeDxcTrace(Buffer.from([0xff])));
  assert.throws(()=>analyzeDxcTrace(Buffer.alloc(4*1024*1024+1)),/Bounded/);
});
