import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeCompletionPhases as analyze} from '../tools/helpers/completion-phase-analysis.mjs';
import {AERIAL_HDR_STATES} from '../tools/verify-aerial-rgb-rhi.mjs';
function fixture() {
  const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'];
  return {schema:1,completionPhaseDiagnostic:true,sequence,warmFrames:8,measuredFrames:32,errors:[],diagnostics:[],
    cohorts:sequence.map((role,index)=>({index,enabled:role==='candidate',states:AERIAL_HDR_STATES.map(name=>({name,
      frames:Array.from({length:40},(_,i)=>({gpu:{gpuFrameMs:i<8?999:5,gpuPassTruncated:false},cpu:{submitMs:1,fencedMs:i<8?999:11,
        completionPhases:{mappedWaitMs:1,queueWaitMs:2,eventLoopYieldMs:3,diagnosticMs:4,queueObservedAtMs:4}}}))}))}))};
}
const frame=r=>r.cohorts[1].states[0].frames[8];
test('measured phase summaries exclude warm frames and never imply acceptance',()=>{
  const report=fixture(),before=structuredClone(report),r=analyze(report);
  assert.equal(r.diagnosticOnly,true);assert.equal(r.costAccepted,false);assert.equal(r.states.length,12);
  for(const state of r.states)for(const role of Object.values(state.roles)) {
    assert.equal(role.measuredFrames,96);
    assert.deepEqual(role.summaries.fencedMs,{calls:96,medianMs:11,p95Ms:11,maxMs:11});
    assert.equal(role.summaries.gpuFrameMs.maxMs,5);
    assert.equal(role.topFencedFrames.length,3);
  }
  assert.deepEqual(report,before);
});
test('long yield and queue observations remain distinct with exact outlier frame identities',()=>{
  const r=fixture(),frames=r.cohorts[1].states[0].frames;
  frames[11].cpu.completionPhases.eventLoopYieldMs=100;frames[11].cpu.fencedMs=108;
  frames[12].cpu.completionPhases.queueWaitMs=200;frames[12].cpu.completionPhases.queueObservedAtMs=202;
  frames[12].cpu.fencedMs=209;
  const result=analyze(r).states[0].roles.candidate;
  assert.deepEqual(result.topFencedFrames.slice(0,2).map(f=>[f.cohortIndex,f.frameIndex]),[[1,12],[1,11]]);
  assert.equal(result.topFencedFrames[0].completionPhases.eventLoopYieldMs,3);
  assert.equal(result.topFencedFrames[1].completionPhases.queueWaitMs,2);
  assert.equal(result.summaries.queueWaitMs.maxMs,200);
  assert.equal(result.summaries.eventLoopYieldMs.maxMs,100);
});
test('marker, schedule, state/frame shape and every warm phase are mandatory',()=>{
  for(const mutate of [r=>{delete r.completionPhaseDiagnostic;},r=>{r.completionPhaseDiagnostic=1;},
    r=>{r.schema=3;},r=>{r.sequence[0]='candidate';},r=>{r.warmFrames=4;},
    r=>{r.cohorts.pop();},r=>{r.cohorts[0].states[0].name=r.cohorts[0].states[1].name;},
    r=>{r.cohorts[0].states[0].frames.pop();},r=>{delete r.cohorts[0].states[0].frames[0].cpu.completionPhases;}]) {
    const r=fixture();mutate(r);assert.throws(()=>analyze(r));
  }
});
test('missing/nonfinite/negative phases and impossible accounting fail closed',()=>{
  for(const name of ['mappedWaitMs','queueWaitMs','eventLoopYieldMs','diagnosticMs','queueObservedAtMs'])
    for(const value of [undefined,NaN,Infinity,-1]) {
      const r=fixture();frame(r).cpu.completionPhases[name]=value;assert.throws(()=>analyze(r));
    }
  for(const mutate of [f=>{f.cpu.fencedMs=10.999;},f=>{f.cpu.completionPhases.queueObservedAtMs=3;},
    f=>{f.cpu.completionPhases.queueObservedAtMs=5;},f=>{f.cpu.submitMs=NaN;},f=>{f.gpu.gpuFrameMs=-1;}]) {
    const r=fixture();mutate(frame(r));assert.throws(()=>analyze(r));
  }
  const r=fixture();frame(r).cpu.fencedMs=11-Number.EPSILON*4;
  assert.equal(analyze(r).diagnosticOnly,true); // Only numerical-EPS slack.
});
