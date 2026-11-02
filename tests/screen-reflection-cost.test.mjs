import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenReflectionCost} from '../tools/analyze-screen-reflection-cost.mjs';
const passes=['pro-trace','direct-tiled-light-transport','glass-tiled-light-transport',
  'specular-tiled-light-transport','pro-atmosphere','pro-output'];
function fixture(){
  return [40,36,40].map((median,i)=>({report:{frames:240,snapshot:{
    gpuCapability:{available:true},gpuPassTruncated:false,fgSkipCount:0,throttledCount:0,backgroundSkipCount:0,uploadBusyCount:0,
    gpuFrame:{count:120,median,p95:50},gpuPasses:Object.fromEntries(passes.map(p=>[p,{count:120,median:1,p95:2}]))}},
    status:{diagnosticFrames:0,source:{mode:i===1?'candidate':'full',width:788,height:559,
      plan:['trace','direct','glass','specular','atmosphere','output'],
      sourceFrames:{original:i===1?0:240,candidate:i===1?240:0,fallback:0,comparison:0},
      sources:[{id:'specularExpand',originalSHA256:'1'.repeat(64),candidateSHA256:'2'.repeat(64)},
        {id:'trace',originalSHA256:'3'.repeat(64),candidateSHA256:'3'.repeat(64)}]}}}));
}
test('cost gate needs improvement against both controls and acceptable tails',()=>{
  assert.equal(analyzeScreenReflectionCost(fixture()).accepted,true);
  for(const change of [r=>r[2].report.snapshot.gpuFrame.median=37,
    r=>r[1].report.snapshot.gpuFrame.p95=53,r=>r[1].report.snapshot.gpuFrame.median=44]){
    const r=fixture();change(r);assert.equal(analyzeScreenReflectionCost(r).accepted,false);
  }
});
test('instrumentation, fallback, missing samples and source/resolution drift reject',()=>{
  for(const change of [r=>r[1].status.diagnosticFrames=1,r=>r[1].status.source.sourceFrames.fallback=1,
    r=>r[1].status.source.sourceFrames.comparison=1,r=>r[1].status.source.sourceFrames.original=1,
    r=>r[1].status.source.sourceFrames.candidate=0,r=>r[1].status.source.width=400,
    r=>r[1].status.source.sources[0].candidateSHA256='4'.repeat(64),
    r=>r[1].status.source.sources[1].candidateSHA256='5'.repeat(64),
    r=>r[1].report.snapshot.gpuPasses['pro-trace'].count=60,r=>r[1].report.snapshot.gpuFrame.median=NaN,
    r=>r[1].report.snapshot.backgroundSkipCount=1,r=>r[1].report.frames=239]){
    const r=fixture();change(r);assert.throws(()=>analyzeScreenReflectionCost(r));
  }
});
