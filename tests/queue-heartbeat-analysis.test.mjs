import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeQueueHeartbeats as analyze} from '../tools/helpers/queue-heartbeat-analysis.mjs';
import {AERIAL_HDR_STATES} from '../tools/verify-aerial-rgb-rhi.mjs';
function fixture() {
  const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'];
  return {schema:1,completionPhaseDiagnostic:true,queueHeartbeatDiagnostic:true,sequence,warmFrames:8,measuredFrames:32,errors:[],diagnostics:[],
    cohorts:sequence.map((role,index)=>({index,enabled:role==='candidate',states:AERIAL_HDR_STATES.map(name=>({name,
      frames:Array.from({length:40},()=>({gpu:{gpuFrameMs:5,gpuPassTruncated:false},cpu:{submitMs:1,fencedMs:11,
        completionPhases:{mappedWaitMs:1,queueWaitMs:2,eventLoopYieldMs:3,diagnosticMs:4,queueObservedAtMs:4},
        queueHeartbeat:{count:1,maximumGapMs:1,waitMs:2,requestedIntervalMs:1}}}))}))}))};
}
const frame=r=>r.cohorts[1].states[0].frames[8];
test('raw measured observations preserve counts and ratios without changing inputs or acceptance',()=>{
  const r=fixture(),before=structuredClone(r),result=analyze(r);
  assert.equal(result.diagnosticOnly,true);assert.equal(result.costAccepted,false);assert.equal(result.states.length,12);
  for(const state of result.states)for(const role of Object.values(state.roles)) {
    assert.equal(role.observations.length,96);assert.equal(role.heartbeatCountTotal,96);
    assert.equal(role.topWaitFrames.length,3);assert.equal(role.observations[0].maximumGapToWaitRatio,.5);
  }
  assert.deepEqual(r,before);
});
test('equal long waits with and without heartbeat delivery remain distinct raw observations',()=>{
  const r=fixture(),frames=r.cohorts[1].states[0].frames;
  for(const [i,count,gap] of [[11,99,2],[12,0,100]]) {
    frames[i].cpu.completionPhases.queueWaitMs=100;frames[i].cpu.completionPhases.queueObservedAtMs=102;
    frames[i].cpu.fencedMs=109;frames[i].cpu.queueHeartbeat={count,maximumGapMs:gap,waitMs:100,requestedIntervalMs:1};
  }
  const top=analyze(r).states[0].roles.candidate.topWaitFrames;
  assert.deepEqual(top.slice(0,2).map(f=>[f.cohortIndex,f.frameIndex,f.count,f.maximumGapToWaitRatio]),
    [[1,11,99,.02],[1,12,0,1]]);
  assert.ok(top.every(f=>!Object.hasOwn(f,'responsive')));
});
test('zero wait has undefined ratio represented as null, not invented zero',()=>{
  const r=fixture();frame(r).cpu.queueHeartbeat={count:0,maximumGapMs:0,waitMs:0,requestedIntervalMs:1};
  assert.equal(analyze(r).states[0].roles.candidate.observations[0].maximumGapToWaitRatio,null);
});
test('marker, missing warm heartbeat, malformed records and out-of-phase intervals reject',()=>{
  for(const mutate of [r=>{delete r.queueHeartbeatDiagnostic;},r=>{r.queueHeartbeatDiagnostic=1;},
    r=>{delete r.completionPhaseDiagnostic;},r=>{delete r.cohorts[0].states[0].frames[0].cpu.queueHeartbeat;}]) {
    const r=fixture();mutate(r);assert.throws(()=>analyze(r));
  }
  for(const patch of [{count:-1},{count:1.5},{count:Number.MAX_SAFE_INTEGER+1},{waitMs:NaN},
    {waitMs:-1},{waitMs:Infinity},{waitMs:2.01},{maximumGapMs:2.01},{maximumGapMs:-1},
    {maximumGapMs:NaN},{maximumGapMs:undefined,maxGapMs:1},{requestedIntervalMs:2}]) {
    const r=fixture();Object.assign(frame(r).cpu.queueHeartbeat,patch);assert.throws(()=>analyze(r));
  }
  const r=fixture();frame(r).cpu.queueHeartbeat.waitMs=2+Number.EPSILON*2;
  assert.equal(analyze(r).diagnosticOnly,true);
});
