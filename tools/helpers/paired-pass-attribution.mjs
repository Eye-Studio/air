import assert from 'node:assert/strict';
const stats=values=>{
  assert.ok(values.length&&values.every(v=>Number.isFinite(v)&&v>=0));
  const sorted=values.slice().sort((a,b)=>a-b);
  return {calls:values.length,medianMs:sorted[Math.ceil(sorted.length*.5)-1],p95Ms:sorted[Math.ceil(sorted.length*.95)-1]};
};

/** Timing-boundary attribution, not hardware cause. Pass medians do not sum
 * to the median of whole-frame measurements.
 */
export function summarizePairedPasses(frame){
  assert.equal(frame.schema,3);
  assert.deepEqual(frame.order,['canonical','candidate','candidate','canonical','canonical','candidate']);
  assert.equal(frame.cohorts.length,6);assert.equal(frame.warmFramesPerCohort,8);assert.equal(frame.measuredFramesPerCohort,32);
  const names=[...new Set(frame.cohorts.flatMap(c=>c.gpu.flatMap(g=>Object.keys(g.gpuPassMs))))].sort();
  const cohorts=frame.cohorts.map((c,i)=>{
    assert.equal(c.index,i);assert.equal(c.role,frame.order[i]);assert.equal(c.gpu.length,40);
    for(const g of c.gpu){
      assert.equal(g.gpuPassTruncated,false);assert.ok(Number.isFinite(g.gpuFrameMs)&&g.gpuFrameMs>0);
      assert.ok(Object.values(g.gpuPassMs).every(v=>Number.isFinite(v)&&v>=0));
    }
    return {...c,gpu:c.gpu.slice(8)};
  });
  const roles=role=>cohorts.filter(c=>c.role===role).flatMap(c=>c.gpu);
  const compare=(get)=>{
    const values=frames=>frames.map(get).filter(v=>v!==undefined);
    const a=values(roles('canonical')),b=values(roles('candidate'));
    const canonical=a.length?stats(a):null,candidate=b.length?stats(b):null;
    const complete=a.length===96&&b.length===96;
    const pairs=[[0,1],[3,2],[4,5]].map(([a,b])=>{
      const x=values(cohorts[a].gpu),y=values(cohorts[b].gpu);
      return {canonicalCohort:a,candidateCohort:b,canonicalSamples:x.length,candidateSamples:y.length,
        deltaMedianMs:x.length===32&&y.length===32?stats(y).medianMs-stats(x).medianMs:null};
    });
    return {availability:complete?'complete':'sparse',canonical,candidate,
      deltaMedianMs:complete?candidate.medianMs-canonical.medianMs:null,pairs};
  };
  return {name:frame.name,wholeFrame:compare(g=>g.gpuFrameMs),
    passes:Object.fromEntries(names.map(name=>[name,compare(g=>g.gpuPassMs[name])])),
    scope:'Measured paired GPU boundaries only; no summed-median or hardware-causality claim'};
}
