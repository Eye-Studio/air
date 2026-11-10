import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeDirectShadowFrameTiming} from '../tools/helpers/direct-shadow-frame-timing.mjs';
const fixture=()=>[0,2,3,-1].flatMap(mode=>['baseline','candidate'].flatMap(name=>
  Array.from({length:4},(_,sample)=>({mode,name,sample,gpuMs:name==='baseline'?2:2.1,
    encodeMs:.1,submitMs:.05,positive:300,exact:true}))));
test('complete-owner budget admits small overhead but rejects a slow mode',()=>{
  const rows=fixture(),accepted=summarizeDirectShadowFrameTiming(rows);
  assert.equal(accepted.accepted,true);assert.equal(accepted.modes.length,4);
  for(const r of rows)if(r.mode===3&&r.name==='candidate')r.gpuMs=3;
  const rejected=summarizeDirectShadowFrameTiming(rows);
  assert.equal(rejected.accepted,false);assert.equal(rejected.modes.find(m=>m.mode===3).accepted,false);
});
test('missing, duplicated, nonfinite, unexecuted or mismatched samples cannot pass',()=>{
  assert.throws(()=>summarizeDirectShadowFrameTiming(fixture().slice(1)));
  const duplicate=fixture();duplicate[0]={...duplicate[1]};assert.throws(()=>summarizeDirectShadowFrameTiming(duplicate));
  for(const patch of [{gpuMs:0},{gpuMs:Infinity},{gpuMs:NaN},{gpuMs:-1},{encodeMs:NaN},
    {submitMs:Infinity},{positive:0},{positive:101.5},{exact:false},{sample:4},{mode:1},{name:'other'}]){
    const rows=fixture();Object.assign(rows[0],patch);assert.throws(()=>summarizeDirectShadowFrameTiming(rows));
  }
});
