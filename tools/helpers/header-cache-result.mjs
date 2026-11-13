const percentile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];

/** Narrow recorded-workload result, never grants production admission. */
export function evaluateHeaderCacheResult(report){
  const roles=['canonical','header-cache','header-cache','canonical','canonical','header-cache'];
  if(report?.headerCache!==true||report.defaultActivated!==false||report.cohorts?.length!==6
    ||report.errors?.length!==0||report.diagnostics?.length!==0||report.analyses?.length!==6||report.moving?.length!==4)
    throw Error('Complete header cache comparison required');
  const rows=report.cohorts.map((c,i)=>{
    if(c.mode!==roles[i]||c.gpu?.length!==24||c.uniforms?.length!==24)
      throw Error('Balanced ABBAAB cache cohorts required');
    const values=c.gpu.map(s=>{
      if(s.gpuPassTruncated!==false||!Number.isFinite(s.gpuFrameMs)||s.gpuFrameMs<=0
        ||!Number.isFinite(s.gpuPassMs?.['pro-atmosphere'])||s.gpuPassMs['pro-atmosphere']<0)
        throw Error('Complete GPU timestamps required');
      return s.gpuFrameMs;
    });
    return {mode:c.mode,medianMs:percentile(values,.5),p95Ms:percentile(values,.95)};
  });
  const select=role=>rows.filter(r=>r.mode===role);
  const canonicalMedianMs=percentile(select('canonical').map(r=>r.medianMs),.5);
  const candidateMedianMs=percentile(select('header-cache').map(r=>r.medianMs),.5);
  const qualityPassed=[...report.analyses,...report.moving].every(a=>a.status==='PASS');
  const medianGain=1-candidateMedianMs/canonicalMedianMs;
  const p95Ratio=Math.max(...select('header-cache').map(r=>r.p95Ms))/Math.min(...select('canonical').map(r=>r.p95Ms));
  return {rows,canonicalMedianMs,candidateMedianMs,qualityPassed,medianGain,p95Ratio,
    workloadGatePassed:qualityPassed&&medianGain>=.05&&p95Ratio<=1.05,
    productionAccepted:false,scope:'Only recorded observed-view workload. Requires independent HDR/source verification; no malformed-packet, cross-platform, startup or whole-game acceptance.'};
}
