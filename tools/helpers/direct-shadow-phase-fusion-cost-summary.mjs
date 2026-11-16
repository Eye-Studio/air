const MODES=[0,.5,1.5,2,2.5,3,-1,-2];
const quantile=(values,q)=>[...values].sort((a,b)=>a-b)[Math.floor(values.length*q)];

/** Frozen protocol: 12 warm + 28 steady frames per role/mode. GPU Direct-owner
 * timestamps only; not complete game FPS or a controlled cold compiler test. */
export function summarizeShadowPhaseFusionCost(records){
  if(!Array.isArray(records)||records.length!==640)throw Error('Complete 640-frame fusion cohort required');
  const seen=new Set();
  for(const r of records){
    if(!MODES.includes(r.mode)||!['baseline','candidate'].includes(r.name)
      ||!Number.isInteger(r.sample)||r.sample< -12||r.sample>27
      ||!Number.isFinite(r.gpuMs)||r.gpuMs<=0||r.exact!==true)
      throw Error('Invalid fusion frame record');
    const key=[r.mode,r.name,r.sample].join(':');
    if(seen.has(key))throw Error('Duplicate fusion frame record');seen.add(key);
  }
  const states=MODES.map(mode=>{
    const metrics={};
    for(const name of ['baseline','candidate']){
      const rows=records.filter(r=>r.mode===mode&&r.name===name);
      if(rows.length!==40)throw Error('Incomplete fusion mode/role');
      const warm=rows.filter(r=>r.sample<0).map(r=>r.gpuMs);
      const steady=rows.filter(r=>r.sample>=0).map(r=>r.gpuMs);
      const all=rows.map(r=>r.gpuMs);
      metrics[name]={steadyMedian:quantile(steady,.5),steadyP95:quantile(steady,.95),
        inclusiveMedian:quantile(all,.5),inclusiveP95:quantile(all,.95),warmMaximum:Math.max(...warm)};
    }
    const ratios=Object.fromEntries(Object.keys(metrics.baseline).map(k=>[k,metrics.candidate[k]/metrics.baseline[k]]));
    return {mode,...metrics,ratios,passed:Object.values(ratios).every(r=>r<=1.05)};
  });
  return {scope:'Direct-owner GPU timestamps; not game FPS, native or cold compilation',
    warmFramesPerRole:12,steadyFramesPerRole:28,ratioLimit:1.05,
    quantileRule:'sorted[floor(n*q)]',states,passed:states.every(s=>s.passed)};
}
