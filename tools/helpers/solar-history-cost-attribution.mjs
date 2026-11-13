const quantile=(values,p)=>{
  const sorted=values.slice().sort((a,b)=>a-b);
  return sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];
};

/** Offline attribution only: individual pass quantiles must not be summed. */
export function attributeSolarHistoryCost(report){
  if(!report||report.cohorts?.length!==6||report.defaultActivated!==false
    ||report.performanceAccepted!==false)throw Error('Explicit six-cohort research report required');
  const expected=['canonical','candidate','candidate','canonical','canonical','candidate'];
  const cohorts=report.cohorts.map((c,index)=>{
    if(c.role!==expected[index]||c.gpu?.length!==24)throw Error('Balanced ABBAAB measurements required');
    for(const row of c.gpu){
      if(row.gpuPassTruncated!==false||!Number.isFinite(row.gpuFrameMs)||row.gpuFrameMs<=0
        ||!row.gpuPassMs||Object.values(row.gpuPassMs).some(v=>!Number.isFinite(v)||v<0))
        throw Error('Complete finite GPU timestamps required');
    }
    const keys=[...new Set(c.gpu.flatMap(row=>Object.keys(row.gpuPassMs)))].sort();
    const passes=keys.map(name=>{
      if(c.gpu.some(row=>!Object.hasOwn(row.gpuPassMs,name)))throw Error('Pass missing from cohort frame');
      const values=c.gpu.map(row=>row.gpuPassMs[name]);
      return {name,medianMs:quantile(values,.5),p95Ms:quantile(values,.95)};
    }).sort((a,b)=>b.medianMs-a.medianMs);
    return {index,role:c.role,medianMs:quantile(c.gpu.map(r=>r.gpuFrameMs),.5),passes};
  });
  const medians=role=>cohorts.filter(c=>c.role===role).map(c=>c.medianMs);
  const canonicalMs=quantile(medians('canonical'),.5),candidateMs=quantile(medians('candidate'),.5);
  return {cohorts,canonicalMs,candidateMs,reductionFraction:1-candidateMs/canonicalMs,
    scope:'Recorded stationary GPU cohorts only. Pass quantiles are not additive, causal attribution, moving-camera speed, startup time or ordinary browser FPS.'};
}
