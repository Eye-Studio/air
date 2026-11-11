import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {validateAtmosphereBudgetPair,validateAtmospherePairTiming,validateAtmosphereFramePair} from '../tools/atmosphere-budget-evidence.mjs';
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
function frameInput(){
  const pixels=Buffer.alloc(1024*640*4),order=['canonical','candidate','candidate','canonical','canonical','candidate'],images={};
  const report={schema:1,name:'sun-0-ground',warmFramesPerCohort:1,order,errors:[],diagnostics:[],cohorts:order.map((role,index)=>{
    const name='frame-pair-sun-0-ground-'+index+'-'+role;images[name]=pixels;
    return {role,index,image:{name,sha256:sha(pixels)},gpu:Array.from({length:4},()=>({gpuFrameMs:role==='canonical'?100:1,gpuPassTruncated:false})),
      cpu:Array.from({length:4},()=>({submitMs:1,fencedMs:101})),counters:Array.from({length:4},()=>({buffers:0,textures:0,writeTextureCalls:0}))};
  })};return {report,images};
}
test('whole-frame ABBAAB recomputes nine measured samples per role and rejects churn/image/order corruption',()=>{
  const v=frameInput(),r=validateAtmosphereFramePair(v.report,v.images);
  assert.equal(r.accepted,true);assert.equal(r.canonical.calls,9);assert.equal(r.medianRatio,.01);
  for(const mutate of [
    v=>{v.report.order.reverse();},v=>{v.report.cohorts[0].gpu.pop();},
    v=>{v.report.cohorts[0].counters[1].textures=1;},v=>{v.report.cohorts[0].image.sha256='0'.repeat(64);},
    v=>{v.report.cohorts[0].gpu[0].gpuPassTruncated=true;},v=>{v.report.warmFramesPerCohort=0;},
  ]){const v=frameInput();mutate(v);assert.throws(()=>validateAtmosphereFramePair(v.report,v.images));}
  const slower=frameInput();for(const c of slower.report.cohorts)if(c.role==='candidate')for(const g of c.gpu)g.gpuFrameMs=106;
  assert.equal(validateAtmosphereFramePair(slower.report,slower.images).accepted,false,'Do not relax existing5% gate');
});
test('long schema2 keeps all96 measured samples per role and unchanged5% gates',()=>{
  const make=()=>{
    const v=frameInput();Object.assign(v.report,{schema:2,warmFramesPerCohort:8,measuredFramesPerCohort:32});
    for(const c of v.report.cohorts)for(const key of ['gpu','cpu','counters'])
      c[key]=Array.from({length:40},(_,i)=>structuredClone(c[key][i%4]));
    return v;
  };
  const v=make(),r=validateAtmosphereFramePair(v.report,v.images);assert.equal(r.candidate.calls,96);assert.equal(r.accepted,true);
  for(const c of v.report.cohorts)if(c.role==='candidate')for(const g of c.gpu)g.gpuFrameMs=106;
  assert.equal(validateAtmosphereFramePair(v.report,v.images).accepted,false);
  for(const mutate of [
    v=>v.report.warmFramesPerCohort=9,v=>v.report.measuredFramesPerCohort=31,
    v=>v.report.cohorts[1].gpu.pop(),v=>v.report.cohorts[2].counters[30].buffers=1,
  ]){const x=make();mutate(x);assert.throws(()=>validateAtmosphereFramePair(x.report,x.images));}
});
test('inclusive schema3 requires steady, transition-inclusive, paired and comparable-control gates',()=>{
  const make=()=>{
    const v=frameInput();Object.assign(v.report,{schema:3,warmFramesPerCohort:8,measuredFramesPerCohort:32,transitionInclusive:true});
    for(const c of v.report.cohorts){
      c.gpu=Array.from({length:40},()=>({gpuFrameMs:100,gpuPassTruncated:false}));
      for(const key of ['cpu','counters'])c[key]=Array.from({length:40},()=>structuredClone(c[key][0]));
    }
    return v;
  };
  const good=make(),r=validateAtmosphereFramePair(good.report,good.images);
  assert.equal(r.accepted,true);assert.equal(r.canonical.calls,96);assert.equal(r.allCanonical.calls,120);
  assert.equal(r.measurementComparable,true);assert.equal(r.pairs.length,3);
  const warm=make();for(const c of warm.report.cohorts)if(c.role==='candidate')for(const g of c.gpu.slice(0,8))g.gpuFrameMs=200;
  const wr=validateAtmosphereFramePair(warm.report,warm.images);assert.equal(wr.medianRatio,1);assert.equal(wr.p95Ratio,1);
  assert.equal(wr.allP95Ratio,2);assert.equal(wr.accepted,false,'Warm-frame tails cannot be hidden');
  const sparse=make();for(const c of sparse.report.cohorts)if(c.role==='candidate')for(const g of c.gpu.slice(0,2))g.gpuFrameMs=10000;
  const sr=validateAtmosphereFramePair(sparse.report,sparse.images);
  assert.equal(sr.allP95Ratio,1);assert.equal(sr.warmMaximumRatio,100);assert.equal(sr.accepted,false,'Sparse transition stalls must fail even below pooledP95');
  const drift=make();for(const g of drift.report.cohorts[4].gpu)g.gpuFrameMs=110;
  const dr=validateAtmosphereFramePair(drift.report,drift.images);assert.equal(dr.measurementComparable,false);assert.equal(dr.accepted,false);
  const slower=make();for(const c of slower.report.cohorts)if(c.role==='candidate')for(const g of c.gpu)g.gpuFrameMs=106;
  assert.equal(validateAtmosphereFramePair(slower.report,slower.images).accepted,false,'Original5% thresholds remain unchanged');
  for(const mutate of [v=>delete v.report.transitionInclusive,v=>v.report.cohorts[1].cpu.pop(),v=>v.report.measuredFramesPerCohort=33]){
    const v=make();mutate(v);assert.throws(()=>validateAtmosphereFramePair(v.report,v.images));
  }
});
