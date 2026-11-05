import { createHash } from 'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function analyzeTerrainHitPassReport(report,fixture){
  if(report?.inputSha256!==sha(JSON.stringify(fixture))||report?.pass!==true||!Array.isArray(report.errors)||report.errors.length!==0
      ||fixture.distanceAllowanceMeters!==1e-4||fixture.normalAllowance!==2e-4
      ||JSON.stringify(report.reports?.map(v=>v.viewIndex))!=='[0,1,0]')throw Error('Complete input-bound terrain hit pass report required');
  let failures=0,hits=0,empty=0,maxDistanceError=0,maxNormalError=0;
  for(const run of report.reports){
    const expected=fixture.views[run.viewIndex].expected;
    if(!Array.isArray(run.words)||run.words.length!==fixture.width*fixture.height*4
        ||!run.words.every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff))throw Error('Complete terrain hit words required');
    const words=Uint32Array.from(run.words),data=new Float32Array(words.buffer);
    if(sha(words)!==run.sha256)throw Error('Terrain hit word hash mismatch');
    for(let i=0;i<expected.length;i++){
      const nearest=expected[i],at=i*4;
      if(!nearest){empty++;failures+=Number(words.subarray(at,at+4).some(v=>v!==0));continue;}
      hits++;const valid=data.subarray(at,at+4).every(Number.isFinite)&&data[at+3]>0;
      const distanceError=valid?Math.abs(nearest[0].t-data[at+3]):Infinity;
      const normalError=valid?Math.min(...nearest.map(h=>Math.hypot(...h.normal.map((v,k)=>v-data[at+k])))):Infinity;
      maxDistanceError=Math.max(maxDistanceError,distanceError);maxNormalError=Math.max(maxNormalError,normalError);
      failures+=Number(distanceError>1e-4||normalError>2e-4);
    }
  }
  const restoredExact=report.reports[0].sha256===report.reports[2].sha256;
  const pooled=report.stats?.targetAllocations===1&&report.stats.uniformAllocations===1
    &&report.meshStats?.allocations===1&&report.meshStats.cacheHits===3;
  const drained=report.finalStats?.pass?.closed===true&&report.finalStats?.source?.disposed===true
    &&['bytes','slots','frames','jobs','failures'].every(k=>report.finalStats?.pass?.[k]===0)
    &&['bytes','resources','frameLeases','pendingCompletions','failures'].every(k=>report.finalStats?.source?.[k]===0);
  return {terrainHitPassAccepted:failures===0&&restoredExact&&pooled&&drained&&report.wrongFrameRejected===true,
    failures,hits,empty,maxDistanceError,maxNormalError,restoredExact,pooled,drained,
    ordinarySceneAccepted:false,performanceAccepted:false};
}
