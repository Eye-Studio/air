import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCameraSolarMetadata,analyzeCanonicalCohorts} from '../tools/camera-solar-evidence.mjs';
const packet=values=>{const b=Buffer.alloc(16);values.forEach((v,i)=>b.writeFloatLE(v,i*4));return b;};
test('metadata distinguishes exact uncached control and current producer including blocked Sun',()=>{
  assert.equal(validateCameraSolarMetadata(packet([0,0,0,0]),'canonical'),0);
  for(const od of [-1,0,12400])assert.equal(validateCameraSolarMetadata(packet([od,0,0,1]),'candidate'),od);
});
test('metadata rejects stale, invalid, partial and nonfinite captures',()=>{
  for(const [values,role]of [
    [[1,0,0,0],'canonical'],[[0,0,0,1],'canonical'],[[0,0,0,0],'candidate'],
    [[NaN,0,0,1],'candidate'],[[Infinity,0,0,1],'candidate'],[[2,1,0,1],'candidate'],[[2,0,1,1],'candidate'],
  ])assert.throws(()=>validateCameraSolarMetadata(packet(values),role));
  assert.throws(()=>validateCameraSolarMetadata(Buffer.alloc(12),'candidate'));
  assert.throws(()=>validateCameraSolarMetadata(Buffer.alloc(16),'other'));
});
test('primary-miss v2 explicitly admits zero skipped query, never stale data or legacy flag2',()=>{
  const skipped=packet([0,0,0,2]);assert.throws(()=>validateCameraSolarMetadata(skipped,'candidate'));
  assert.equal(validateCameraSolarMetadata(skipped,'candidate',{primaryDemand:true}),0);
  assert.throws(()=>validateCameraSolarMetadata(packet([2,0,0,2]),'candidate',{primaryDemand:true}));
  assert.throws(()=>validateCameraSolarMetadata(packet([0,1,0,2]),'candidate',{primaryDemand:true}));
  assert.throws(()=>validateCameraSolarMetadata(skipped,'canonical',{primaryDemand:true}));
});
test('cost v3 admits only authenticated cleared fallback, not stale or legacy candidate0',()=>{
  const empty=packet([0,0,0,0]);assert.throws(()=>validateCameraSolarMetadata(empty,'candidate',{primaryDemand:true}));
  assert.equal(validateCameraSolarMetadata(empty,'candidate',{primaryDemand:true,costPolicy:true}),0);
  assert.throws(()=>validateCameraSolarMetadata(packet([1,0,0,0]),'candidate',{primaryDemand:true,costPolicy:true}));
  assert.throws(()=>validateCameraSolarMetadata(empty,'candidate',{costPolicy:true}));
});
test('canonical cohort variability is diagnostic only and preserves all measured control samples',()=>{
  const cohorts=['canonical','candidate','candidate','canonical','canonical','candidate'].map((role,index)=>({
    index,role,gpu:[999,10,10,index===4?12:10].map(gpuFrameMs=>({gpuFrameMs})),
  }));
  const result=analyzeCanonicalCohorts({schema:1,cohorts});
  assert.equal(result.medianSpread,1);assert.equal(result.maximumSpread,1.2);
  assert.equal(Object.hasOwn(result,'accepted'),false,'A/A variability must not promote or waive candidate failure');
  cohorts[4].gpu[3].gpuFrameMs=NaN;assert.throws(()=>analyzeCanonicalCohorts({schema:1,cohorts}));
});
