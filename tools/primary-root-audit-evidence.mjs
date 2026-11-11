import assert from 'node:assert/strict';

/** A larger-budget scalar control diagnoses truncation, not analytic exact roots. */
export function summarizePrimaryRootAudit({rays,baseline,candidate,reference,count}){
  assert.equal(count,512*20);
  for(const data of [rays,baseline,candidate,reference]){
    assert.ok(data instanceof Float32Array);assert.equal(data.length,count*8);assert.ok(data.every(Number.isFinite));
  }
  const result={count,baselineHits:0,candidateHits:0,referenceHits:0,baselineLimits:0,candidateLimits:0,referenceLimits:0,
    baselineFalseMisses:0,candidateFalseMisses:0,candidateFalseHits:0,maxCandidateReferenceDistance:0,
    maxCandidateFieldResidual:0,candidateFieldBandFailures:0,baselinePrefixDifferences:0};
  for(let i=0;i<count;i++){
    const at=i*8,a=baseline[at],b=candidate[at],r=reference[at];
    assert.equal(rays[at+3],Math.fround(.01));assert.equal(rays[at+7],Math.fround(1e12));
    assert.ok(Math.abs(Math.hypot(...rays.subarray(at+4,at+7))-1)<1e-5);
    for(const [data,limit]of [[baseline,1024],[candidate,1024],[reference,32768]]){
      assert.ok(Number.isInteger(data[at+7])&&data[at+7]>=0&&data[at+7]<=limit);
      assert.ok(data[at]===-1||data[at]>.01,'Miss or positive canonical root');
    }
    result.baselineHits+=a>0;result.candidateHits+=b>0;result.referenceHits+=r>0;
    result.baselineLimits+=baseline[at+7]===1024;result.candidateLimits+=candidate[at+7]===1024;result.referenceLimits+=reference[at+7]===32768;
    result.baselineFalseMisses+=a<0&&r>0;result.candidateFalseMisses+=b<0&&r>0;result.candidateFalseHits+=b>0&&r<0;
    if(a>0&&a!==r)result.baselinePrefixDifferences++;
    if(b>0){
      result.maxCandidateFieldResidual=Math.max(result.maxCandidateFieldResidual,Math.abs(candidate[at+1]));
      const tolerance=Math.max(Math.fround(.05),Math.fround(Math.abs(b)*Math.fround(1e-6)));
      result.candidateFieldBandFailures+=Math.abs(candidate[at+1])>tolerance;
    }
    if(b>0&&r>0)result.maxCandidateReferenceDistance=Math.max(result.maxCandidateReferenceDistance,Math.abs(b-r));
  }
  return {...result,passed:result.referenceLimits===0&&result.baselinePrefixDifferences===0&&result.candidateFalseMisses===0
    &&result.candidateFalseHits===0&&result.candidateFieldBandFailures===0,
    limits:'Same captured scalar field/root equations with32768 QA steps versus1024 production; repacked uniforms and identical GPU-generated strip rays. Not analytic exact first-zero proof, ordinary full-scene image/FPS or all-terrain acceptance.'};
}
