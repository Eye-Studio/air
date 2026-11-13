import assert from 'node:assert/strict';
import { analyzeCompletionPhases } from './completion-phase-analysis.mjs';

const ROLES=['canonical','candidate','candidate','canonical','canonical','candidate'];
const finite=(value,name)=>assert.ok(Number.isFinite(value)&&value>=0,'Finite nonnegative heartbeat '+name+' required');

/** Host timer observations during a queue wait. Count/gaps cannot identify GPU
 * execution, event-loop responsiveness or the cause of a delayed completion.
 */
export function analyzeQueueHeartbeats(report) {
  assert.equal(report?.queueHeartbeatDiagnostic,true,'Explicit queue heartbeat diagnostic marker required');
  analyzeCompletionPhases(report); // Validate the entire original schedule and every phase, including warm frames.
  const groups=new Map();
  for(const [cohortIndex,cohort] of report.cohorts.entries())for(const state of cohort.states) {
    if(!groups.has(state.name))groups.set(state.name,{canonical:[],candidate:[]});
    for(const [frameIndex,frame] of state.frames.entries()) {
      const h=frame.cpu.queueHeartbeat,queueWaitMs=frame.cpu.completionPhases.queueWaitMs;
      assert.ok(h&&typeof h==='object'&&!Array.isArray(h),'Queue heartbeat required on every frame');
      assert.ok(Number.isSafeInteger(h.count)&&h.count>=0,'Safe nonnegative heartbeat count required');
      assert.equal(h.requestedIntervalMs,1,'Exact requested one-millisecond timer interval required');
      for(const key of ['maximumGapMs','waitMs'])finite(h[key],key);
      const epsilon=64*Number.EPSILON*Math.max(1,queueWaitMs,h.waitMs,h.maximumGapMs);
      assert.ok(h.waitMs<=queueWaitMs+epsilon,'Heartbeat wait must fit queue phase');
      assert.ok(h.maximumGapMs<=h.waitMs,'Maximum heartbeat gap must fit observed wait');
      if(frameIndex>=8)groups.get(state.name)[ROLES[cohortIndex]].push({cohortIndex,frameIndex,
        gpuFrameMs:frame.gpu.gpuFrameMs,queueWaitMs,count:h.count,maximumGapMs:h.maximumGapMs,
        waitMs:h.waitMs,requestedIntervalMs:h.requestedIntervalMs,
        maximumGapToWaitRatio:h.waitMs===0?null:h.maximumGapMs/h.waitMs});
    }
  }
  const states=[...groups].map(([name,roles])=>({name,roles:Object.fromEntries(Object.entries(roles).map(([role,observations])=>{
    assert.equal(observations.length,96);
    const heartbeatCountTotal=observations.reduce((n,f)=>n+f.count,0);
    assert.ok(Number.isSafeInteger(heartbeatCountTotal),'Safe aggregate heartbeat count required');
    const topWaitFrames=observations.slice().sort((a,b)=>b.waitMs-a.waitMs||a.cohortIndex-b.cohortIndex||a.frameIndex-b.frameIndex).slice(0,3);
    return [role,{measuredFrames:observations.length,heartbeatCountTotal,observations,topWaitFrames}];
  }))}));
  return {diagnosticOnly:true,costAccepted:false,warmFrames:8,measuredFramesPerCohort:32,states,
    scope:'Raw host timer observations only. No responsiveness threshold, causal attribution, GPU execution-time inference or performance acceptance. maximumGapToWaitRatio is null for zero wait; no interpolation or timer-rate guarantee.'};
}
