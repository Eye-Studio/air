export function endpointPairCases(randomCount=8192){
  const result=[];
  const values=[0,0x80000000,1,0x80000001,0x007fffff,0x00800000,0x80800000,
    0x3f800000,0xbf800000,0x40000000,0xc0000000,0x7f7fffff,0xff7fffff,
    0x7f800000,0xff800000,0x7fc00001];
  for(const a of values)for(const b of values){
    result.push([a,a,1,0,b,b,1,0]);
    result.push([a,a,7,0,b,b,0,0]);
    result.push([a,a,0,0,b,b,0xffffffff,0]);
  }
  // Preserve the distinction between +0 and -0 even though they compare equal.
  result.push([0x80000000,0,1,0,0x3f800000,0x3f800000,1,0]);
  result.push([0,0x80000000,1,0,0xbf800000,0xbf800000,1,0]);
  result.push([0x3f800000,0x3f800000,1,0,0x80000000,0,1,0]);
  let seed=0x13579bdf;
  const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};
  for(let i=0;i<randomCount;i++){
    const a=next(),b=next();
    // Increasing bit patterns are monotonic within each positive normal range.
    const pa=0x00800000+(a%0x7effff00),pb=0x00800000+(b%0x7effff00);
    const aHi=i%2===0?pa:pa+(next()%127),bHi=i%3===0?pb:pb+(next()%127);
    const negative=(i&4)!==0;
    result.push(negative?[aHi|0x80000000,pa|0x80000000,1,0,pb,bHi,1,0]:[pa,aHi,1,0,pb,bHi,1,0]);
  }
  return result;
}

export function uniqueEndpointPairs(a,b){
  const sameA=a[0]===a[1],sameB=b[0]===b[1];
  const count=(sameA?1:2)*(sameB?1:2),mask=sameB?1:2;
  return Array.from({length:count},(_,k)=>[a[(k&mask)?1:0],b[(k&1)&&!sameB?1:0]]);
}
