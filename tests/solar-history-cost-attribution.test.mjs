import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {attributeSolarHistoryCost} from '../tools/helpers/solar-history-cost-attribution.mjs';

const fixture=()=>({defaultActivated:false,performanceAccepted:false,cohorts:
  ['canonical','candidate','candidate','canonical','canonical','candidate'].map(role=>({role,
    gpu:Array.from({length:24},()=>({gpuFrameMs:role==='canonical'?10:5,gpuPassTruncated:false,gpuPassMs:{trace:2,atmosphere:role==='canonical'?7:2}}))}))});

test('attribution preserves balanced cohort medians without adding pass quantiles',()=>{
  const r=attributeSolarHistoryCost(fixture());
  assert.equal(r.canonicalMs,10);assert.equal(r.candidateMs,5);assert.equal(r.reductionFraction,.5);
  assert.equal(r.cohorts[0].passes[0].name,'atmosphere');
});

test('partial, reordered and invalid GPU observations reject',()=>{
  for(const mutate of [r=>r.cohorts.pop(),r=>r.cohorts[0].role='candidate',
    r=>r.cohorts[0].gpu[0].gpuPassTruncated=true,r=>r.cohorts[0].gpu[0].gpuPassMs.trace=NaN,
    r=>delete r.cohorts[0].gpu[0].gpuPassMs.trace,r=>r.defaultActivated=true]){
    const r=fixture();mutate(r);assert.throws(()=>attributeSolarHistoryCost(r));
  }
});

test('observed target locates remaining canonical GPU costs',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-observed-view-20261113/gpu.zip',import.meta.url)));
  const r=attributeSolarHistoryCost(JSON.parse(Buffer.from(files['solar-history-pair.json'])));
  assert.equal(r.canonicalMs,59.31008);assert.equal(r.candidateMs,29.687808);
  const first=r.cohorts[0].passes;
  assert.equal(first[0].name,'pro-atmosphere');assert.equal(first[0].medianMs,30.14656);
  assert.equal(first.find(p=>p.name==='pro-trace').medianMs,11.534336);
  assert.equal(first.find(p=>p.name==='direct-tiled-light-transport').medianMs,12.45184);
});
