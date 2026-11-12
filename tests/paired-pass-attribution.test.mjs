import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizePairedPasses} from '../tools/helpers/paired-pass-attribution.mjs';
const order=['canonical','candidate','candidate','canonical','canonical','candidate'];
function fixture(){return {schema:3,name:'control',order,warmFramesPerCohort:8,measuredFramesPerCohort:32,
  cohorts:order.map((role,index)=>({role,index,gpu:Array.from({length:40},(_,i)=>({gpuFrameMs:i<8?999:role==='canonical'?4:6,
    gpuPassMs:{atmosphere:i<8?999:role==='canonical'?3:5,other:1},gpuPassTruncated:false}))}))};}
test('paired pass statistics exclude warm frames and preserve all AB/BA pair deltas',()=>{
  const r=summarizePairedPasses(fixture());
  assert.equal(r.wholeFrame.deltaMedianMs,2);assert.equal(r.passes.atmosphere.deltaMedianMs,2);
  assert.equal(r.passes.other.deltaMedianMs,0);assert.equal(r.passes.atmosphere.canonical.calls,96);
  assert.deepEqual(r.passes.atmosphere.pairs.map(p=>p.deltaMedianMs),[2,2,2]);
});
test('sparse passes remain explicitly sparse, never fabricated zero-cost observations',()=>{
  const f=fixture();f.cohorts[1].gpu[10].gpuPassMs.optional=0;
  const r=summarizePairedPasses(f).passes.optional;
  assert.equal(r.availability,'sparse');assert.equal(r.canonical,null);assert.equal(r.candidate.calls,1);
  assert.equal(r.deltaMedianMs,null);assert.ok(r.pairs.every(p=>p.deltaMedianMs===null));
});
test('truncated, invalid and malformed cohorts cannot produce attribution',()=>{
  for(const mutate of [f=>f.cohorts[0].gpu[9].gpuPassTruncated=true,
    f=>f.cohorts[0].gpu[9].gpuPassMs.atmosphere=NaN,
    f=>f.cohorts[0].gpu.pop(),f=>f.cohorts[0].role='candidate']){
    const f=fixture();mutate(f);assert.throws(()=>summarizePairedPasses(f));
  }
});
