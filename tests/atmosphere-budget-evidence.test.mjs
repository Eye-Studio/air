import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {validateAtmosphereBudgetPair} from '../tools/atmosphere-budget-evidence.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
function input(){
  const baseline=Buffer.alloc(4096*320),candidate=Buffer.from(baseline);
  const canonicalSource=Buffer.from('canonical'),candidateSource=Buffer.from('candidate');
  return {name:'sun-0-ground',baseline,candidate,canonicalSource,candidateSource,report:{
    metadata:{name:'sun-0-ground',mode:'same-frame-single-pass-budget-not-aerial-field',
      canonicalSha256:sha(canonicalSource),candidateSha256:sha(candidateSource)},
    width:512,height:320,bytesPerRow:4096,
    analysis:analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate}),
    raw:{canonicalSha256:sha(baseline),candidateSha256:sha(candidate)},
  }};
}
test('HDR verifier recomputes raw pair and exact metadata rather than summary acceptance',()=>{
  assert.equal(validateAtmosphereBudgetPair(input()).exact,true);
  for(const mutate of [
    v=>{v.report.analysis.status='FAIL';},v=>{v.report.metadata.name='other';},
    v=>{v.report.metadata.mode='aerial';},v=>{v.report.width=256;},
    v=>{v.report.raw.candidateSha256='0'.repeat(64);},v=>{v.candidate[0]=1;},
    v=>{v.candidateSource=v.canonicalSource;},
  ]){const v=input();v.report.analysis=structuredClone(v.report.analysis);mutate(v);
    assert.throws(()=>validateAtmosphereBudgetPair(v));}
});
test('authentic hashes cannot waive out-of-budget or nonfinite raw HDR',()=>{
  for(const word of [0x3c00,0x7c00,0x7e00]){
    const v=input();v.candidate.writeUInt16LE(word,0);v.report.raw.candidateSha256=sha(v.candidate);
    if(word===0x3c00)v.report.analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,...v});
    assert.throws(()=>validateAtmosphereBudgetPair(v));
  }
});
