import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {validateAtmosphereBudgetPair,validateAtmospherePairTiming} from '../tools/atmosphere-budget-evidence.mjs';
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
function timing(){
  const raw=Buffer.alloc(384),order=['A','B','B','A','A','B'];
  const report={passed:true,errors:[],resourcesClosed:true,resourcesDestroyed:3,width:512,height:320,
    queryCount:48,bytes:384,timestampUnit:'nanoseconds',order,samples:[],canonicalNs:[],candidateNs:[]};
  for(let i=0;i<24;i++){
    const cohort=Math.floor(i/4),role=order[cohort]==='A'?'canonical':'candidate';
    const begin=BigInt(i*2000000),duration=role==='canonical'?1000000:500000,end=begin+BigInt(duration);
    raw.writeBigUInt64LE(begin,i*16);raw.writeBigUInt64LE(end,i*16+8);
    report.samples.push({cohort,role,sample:i%4,beginQuery:i*2,endQuery:i*2+1,
      beginNs:String(begin),endNs:String(end),durationNs:duration});report[role+'Ns'].push(duration);
  }
  return {report,raw};
}
test('paired timestamp verifier recomputes every duration, order and summary from raw U64',()=>{
  const good=timing();assert.equal(validateAtmospherePairTiming(good.report,good.raw).medianRatio,.5);
  for(const mutate of [
    v=>{v.report.passed=false;},v=>{v.report.resourcesClosed=false;},v=>{v.report.order.reverse();},
    v=>{v.report.samples[0].durationNs++;},v=>{v.report.candidateNs[0]++;},
    v=>{v.raw.writeBigUInt64LE(0xffffffffffffffffn);},v=>{v.report.samples[3].role='candidate';},
  ]){const v=timing();mutate(v);assert.throws(()=>validateAtmospherePairTiming(v.report,v.raw));}
});
