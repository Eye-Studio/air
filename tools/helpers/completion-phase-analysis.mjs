import assert from 'node:assert/strict';
import { AERIAL_HDR_STATES } from '../verify-aerial-rgb-rhi.mjs';

const SEQUENCE=['canonical','candidate','candidate','canonical','canonical','candidate'];
const DURATIONS=['mappedWaitMs','queueWaitMs','eventLoopYieldMs','diagnosticMs'];
const PHASES=[...DURATIONS,'queueObservedAtMs'];
const finite=(value,label)=>assert.ok(Number.isFinite(value)&&value>=0,'Finite nonnegative '+label+' required');
const slack=(...values)=>64*Number.EPSILON*Math.max(1,...values);
function summarize(values) {
  const sorted=values.slice().sort((a,b)=>a-b);
  return {calls:sorted.length,medianMs:sorted[Math.ceil(sorted.length*.5)-1],
    p95Ms:sorted[Math.ceil(sorted.length*.95)-1],maxMs:sorted.at(-1)};
}

/** Pure host-observation diagnostic. queueObservedAtMs is CUMULATIVE, not an
 * additional duration. Queue waits include host/driver scheduling; no causal
 * attribution, timing acceptance or historical performance inference follows.
 */
export function analyzeCompletionPhases(report) {
  assert.equal(report?.completionPhaseDiagnostic,true,'Explicit completion diagnostic marker required');
  assert.equal(report.schema,1);assert.deepEqual(report.sequence,SEQUENCE);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  assert.equal(report.warmFrames,8);assert.equal(report.measuredFrames,32);
  assert.ok(Array.isArray(report.cohorts)&&report.cohorts.length===6,'Six cohorts required');
  const rows=new Map(AERIAL_HDR_STATES.map(name=>[name,{canonical:[],candidate:[]}]));
  for(const [cohortIndex,cohort]of report.cohorts.entries()) {
    assert.equal(cohort.index,cohortIndex);assert.equal(cohort.enabled,SEQUENCE[cohortIndex]==='candidate');
    assert.ok(Array.isArray(cohort.states)&&cohort.states.length===12,'Twelve states required');
    assert.deepEqual(cohort.states.map(s=>s.name).sort(),[...AERIAL_HDR_STATES].sort(),'Exact unique state set required');
    for(const state of cohort.states) {
      assert.ok(Array.isArray(state.frames)&&state.frames.length===40,'Forty completed frames required');
      for(const [frameIndex,frame]of state.frames.entries()) {
        const cpu=frame?.cpu,p=cpu?.completionPhases,gpuFrameMs=frame?.gpu?.gpuFrameMs;
        assert.ok(p&&typeof p==='object'&&!Array.isArray(p),'Completion phases required on EVERY frame');
        for(const name of PHASES)finite(p[name],name);
        finite(cpu.submitMs,'submitMs');finite(cpu.fencedMs,'fencedMs');finite(gpuFrameMs,'gpuFrameMs');
        assert.ok(gpuFrameMs>0,'Positive GPU frame timestamp required');
        assert.equal(frame.gpu.gpuPassTruncated,false,'Complete GPU timing frame required');
        const sum=DURATIONS.reduce((n,key)=>n+p[key],cpu.submitMs);
        const queueMinimum=cpu.submitMs+p.mappedWaitMs+p.queueWaitMs;
        assert.ok(Number.isFinite(sum)&&Number.isFinite(queueMinimum),'Finite phase sums required');
        const epsilon=slack(sum,cpu.fencedMs,p.queueObservedAtMs,queueMinimum);
        assert.ok(cpu.fencedMs+epsilon>=sum,'Fenced time must contain submit plus four duration phases');
        assert.ok(p.queueObservedAtMs+epsilon>=queueMinimum,'Queue observation cannot precede its measured waits');
        assert.ok(cpu.fencedMs+epsilon>=p.queueObservedAtMs+p.eventLoopYieldMs+p.diagnosticMs,
          'Fenced time must contain queue observation plus later phases');
        if(frameIndex>=8)rows.get(state.name)[SEQUENCE[cohortIndex]].push({cohortIndex,frameIndex,
          submitMs:cpu.submitMs,fencedMs:cpu.fencedMs,gpuFrameMs,
          completionPhases:Object.fromEntries(PHASES.map(key=>[key,p[key]]))});
      }
    }
  }
  const states=[...rows].map(([name,roles])=>({name,roles:Object.fromEntries(Object.entries(roles).map(([role,frames])=>{
    assert.equal(frames.length,96);
    const summaries=Object.fromEntries([...PHASES,'fencedMs','submitMs','gpuFrameMs'].map(key=>[key,
      summarize(frames.map(frame=>PHASES.includes(key)?frame.completionPhases[key]:frame[key]))]));
    const topFencedFrames=frames.slice().sort((a,b)=>b.fencedMs-a.fencedMs||a.cohortIndex-b.cohortIndex||a.frameIndex-b.frameIndex).slice(0,3);
    return [role,{measuredFrames:frames.length,summaries,topFencedFrames}];
  }))}));
  return {diagnosticOnly:true,costAccepted:false,warmFrames:8,measuredFramesPerCohort:32,states,
    scope:'Host-observed completion phases only, not causality or cost acceptance. queueWait includes host/driver scheduling; queueObservedAtMs is cumulative from frame start and is not added as a duration. GPU timestamps remain a separate metric.'};
}
