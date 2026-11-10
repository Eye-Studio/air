const MODES=Object.freeze([0,2,3,-1]);
const median=values=>{const a=[...values].sort((x,y)=>x-y);return (a[1]+a[2])/2;};

/** Warm complete-owner timings only. Not compilation, presentation or game FPS.
 * A small absolute allowance accounts for timestamp/dispatch noise on short work.
 */
export function summarizeDirectShadowFrameTiming(records) {
  if(!Array.isArray(records)||records.length!==32)throw TypeError('Four paired samples per mode required');
  const seen=new Set();
  for(const r of records){
    if(!r||!MODES.includes(r.mode)||!['baseline','candidate'].includes(r.name)
      ||!Number.isInteger(r.sample)||r.sample<0||r.sample>=4||r.exact!==true
      ||!Number.isInteger(r.positive)||r.positive<=100
      ||!['gpuMs','encodeMs','submitMs'].every(k=>Number.isFinite(r[k])&&r[k]>=0)||r.gpuMs===0)
      throw TypeError('Finite nonzero measured GPU work and exact positive output required');
    const key=[r.mode,r.name,r.sample].join(':');
    if(seen.has(key))throw TypeError('Duplicate timing sample');seen.add(key);
  }
  const modes=MODES.map(mode=>{
    const roles=Object.fromEntries(['baseline','candidate'].map(name=>{
      const samples=records.filter(r=>r.mode===mode&&r.name===name);
      if(samples.length!==4)throw TypeError('Missing paired timing samples');
      return [name,Object.fromEntries(['gpuMs','encodeMs','submitMs'].map(k=>[k,median(samples.map(r=>r[k]))]))];
    }));
    const budgetMs=roles.baseline.gpuMs*1.10+.15;
    return {mode,...roles,budgetMs,accepted:roles.candidate.gpuMs<=budgetMs};
  });
  return {accepted:modes.every(m=>m.accepted),modes,
    policy:'candidate median GPU <= baseline median * 1.10 + 0.15ms; warm full Direct owner only'};
}
