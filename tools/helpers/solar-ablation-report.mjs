const sequence=['canonical','visibility-bypass','unit-solar-transmission','unit-solar-transmission','visibility-bypass','canonical'];
const median=values=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length/2)-1];

/** Report deliberately changed lighting; no quality or performance acceptance. */
export function summarizeSolarAblation(report){
  if(report?.diagnosticOnly!==true||report.qualityPreserving!==false||report.defaultActivated!==false
    ||JSON.stringify(report.sequence)!==JSON.stringify(sequence)||report.cohorts?.length!==6
    ||report.errors?.length!==0||report.diagnostics?.length!==0)
    throw Error('Complete successful diagnostic cohorts required');
  const cohorts=report.cohorts.map((c,index)=>{
    if(c.mode!==sequence[index]||c.gpu?.length!==24||c.uniforms?.length!==24)
      throw Error('Balanced current-frame samples required');
    for(const row of c.gpu)if(row.gpuPassTruncated!==false||!Number.isFinite(row.gpuFrameMs)
      ||row.gpuFrameMs<=0||!Number.isFinite(row.gpuPassMs?.['pro-atmosphere']))
      throw Error('Complete actual atmosphere GPU timestamps required');
    return {index,mode:c.mode,frameMedianMs:median(c.gpu.map(r=>r.gpuFrameMs)),
      atmosphereMedianMs:median(c.gpu.map(r=>r.gpuPassMs['pro-atmosphere']))};
  });
  return {diagnosticOnly:true,qualityPreserving:false,cohorts,
    modes:['canonical','visibility-bypass','unit-solar-transmission'].map(mode=>({mode,
      frameMedianMs:median(cohorts.filter(c=>c.mode===mode).map(c=>c.frameMedianMs)),
      atmosphereMedianMs:median(cohorts.filter(c=>c.mode===mode).map(c=>c.atmosphereMedianMs))})),
    scope:'Changed-lighting workload comparison. Not additive operation cost, production acceleration, quality acceptance or ordinary FPS.'};
}
