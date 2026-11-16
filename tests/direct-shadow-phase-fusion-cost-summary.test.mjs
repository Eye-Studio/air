import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeShadowPhaseFusionCost} from '../tools/helpers/direct-shadow-phase-fusion-cost-summary.mjs';
const fixture=()=>[0,.5,1.5,2,2.5,3,-1,-2].flatMap(mode=>['baseline','candidate'].flatMap(name=>
  Array.from({length:40},(_,i)=>({mode,name,sample:i-12,gpuMs:name==='baseline'?2:1.8,exact:true}))));

test('fixed cohort computes warm and steady gates separately without discarding slow frames',()=>{
  const records=fixture(),before=JSON.stringify(records),s=summarizeShadowPhaseFusionCost(records);
  assert.equal(s.passed,true);assert.equal(s.states.length,8);assert.equal(s.states[0].ratios.steadyMedian,.9);
  assert.equal(JSON.stringify(records),before);
  for(const sample of [-12,27]){
    const changed=fixture();changed.find(r=>r.mode===0&&r.name==='candidate'&&r.sample===sample).gpuMs=20;
    const result=summarizeShadowPhaseFusionCost(changed);
    assert.equal(result.passed,sample===27); // One steady maximum is not the fixed P95.
    if(sample<0)assert.equal(result.states[0].ratios.warmMaximum,10);
  }
  const tails=fixture();for(const r of tails)if(r.name==='candidate'&&r.mode===0&&r.sample>=26)r.gpuMs=20;
  assert.equal(summarizeShadowPhaseFusionCost(tails).passed,false);
});

test('missing, duplicate, nonfinite, unequal and nonexact records fail closed',()=>{
  assert.throws(()=>summarizeShadowPhaseFusionCost(fixture().slice(1)));
  for(const mutate of [r=>{r[0]={...r[1]};},r=>{r[0].gpuMs=NaN;},r=>{r[0].exact=false;},
    r=>{r[0].name='reference';},r=>{r[0].sample=28;},r=>{r[0].mode=1;}]){
    const rows=fixture();mutate(rows);assert.throws(()=>summarizeShadowPhaseFusionCost(rows));
  }
});
