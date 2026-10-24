// Deterministic boundary and broad bit-pattern cases, independent of WGSL code.
export function expansionCases(randomCount=16384){
  const records=[];
  for(const magnitude of [0,1,0x007fffff,0x00800000,0x00800001,0x00800020,
    0x3f7fffff,0x3f800000,0x40000000,0x7f7fffdf,0x7f7fffff,0x7f800000,0x7fc00001]){
    for(const sign of [0,0x80000000])for(const steps of [0,1,4,8,16,32])records.push([(magnitude+sign)>>>0,steps]);
  }
  let seed=0x6b8b4567;
  for(let i=0;i<randomCount;i++){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    records.push([seed>>>0,i%33]);
  }
  return records;
}
export function referenceExpansion(raw,steps){
  const step=(bits,up)=>{
    if((bits&0x7fffffff)===0)return up?1:0x80000001;
    return (bits+(((bits>>>31)!==Number(up))?1:-1))>>>0;
  };
  let lo=raw,hi=raw;
  for(let i=0;i<steps;i++){lo=step(lo,false);hi=step(hi,true);}
  const valid=bits=>{const magnitude=bits&0x7fffffff;return magnitude===0||(magnitude>=0x00800000&&magnitude<=0x7f7fffff);};
  return valid(lo)&&valid(hi)?[lo,hi,1]:[0,0,0];
}
