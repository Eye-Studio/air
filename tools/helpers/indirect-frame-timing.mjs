import assert from 'node:assert/strict';

/** Timestamp-query durations, not RAF/FPS or CPU submission latency. */
export function summarizeIndirectFrameTiming(words,samples){
  assert.ok(words instanceof BigUint64Array);
  assert.ok(Number.isSafeInteger(samples)&&samples>=3&&samples<=32);
  assert.equal(words.length,samples*4);
  const rows=[];
  for(let i=0;i<samples;i++){
    const [a,b,c,d]=words.slice(i*4,i*4+4);
    assert.ok(a<=b&&b<=c&&c<=d,'Ordered trace/indirect timestamps required');
    const traceMs=Number(b-a)/1e6,indirectMs=Number(d-c)/1e6,totalMs=Number(d-a)/1e6;
    assert.ok([traceMs,indirectMs,totalMs].every(v=>Number.isFinite(v)&&v>0),'Nonzero finite GPU timing required');
    rows.push({traceMs,indirectMs,totalMs});
  }
  const stats=key=>{
    const sorted=rows.map(r=>r[key]).sort((a,b)=>a-b),n=sorted.length;
    return {min:sorted[0],median:n%2?sorted[(n-1)/2]:(sorted[n/2-1]+sorted[n/2])/2,p95:sorted[Math.ceil(n*.95)-1],max:sorted[n-1]};
  };
  return {samples,rows,trace:stats('traceMs'),indirect:stats('indirectMs'),traceAndIndirect:stats('totalMs'),
    scope:'GPU primary plus exact tiled indirect only; no direct/optics/post/presentation/actor, not ordinary game FPS.'};
}

export const INDIRECT_PROFILE_STAGES=Object.freeze(['classify','traceLane','hitGather','hitRoot','hitResolve','viewGather','viewRoot','volumeGather','sunRoot','resolve']);

export function summarizeIndirectStageTiming(words,tiles){
  assert.ok(words instanceof BigUint64Array&&Number.isSafeInteger(tiles)&&tiles>0&&tiles<=4096);
  assert.equal(words.length,tiles*INDIRECT_PROFILE_STAGES.length*2);
  const totals=Object.fromEntries(INDIRECT_PROFILE_STAGES.map(name=>[name,0]));
  for(let i=0;i<words.length/2;i++){
    const a=words[i*2],b=words[i*2+1];assert.ok(b>=a);
    totals[INDIRECT_PROFILE_STAGES[i%INDIRECT_PROFILE_STAGES.length]]+=Number(b-a)/1e6;
  }
  assert.ok(Object.values(totals).every(Number.isFinite));
  assert.ok(Object.values(totals).some(v=>v>0),'Entire diagnostic span cannot be quantized to zero');
  return {tiles,totals,scope:'Diagnostic split-compute-pass timestamps only; pass boundaries differ from the ordinary one-pass-per-tile owner. Not additive to production frame timings.'};
}
