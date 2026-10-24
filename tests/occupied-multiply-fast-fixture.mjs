const buffer=new ArrayBuffer(4),u=new Uint32Array(buffer),f=new Float32Array(buffer);
export const floatBits=value=>{f[0]=value;return u[0];};
export const bitsFloat=bits=>{u[0]=bits>>>0;return f[0];};
const normal=value=>{const b=floatBits(value)&0x7fffffff;return b===0||(b>=0x00800000&&b<=0x7f7fffff);};
const GATE_LO=Math.fround(1e-12),GATE_HI=Math.fround(1e12);
const endpointOk=v=>v===0||(Math.abs(v)>=GATE_LO&&Math.abs(v)<=GATE_HI);
const admitted=i=>i[2]!==0&&normal(i[0])&&normal(i[1])&&i[0]<=i[1];

/** CPU mirror of the documented multiply-fast admission gate. */
export function multiplyFastDomain(a,b){
  return admitted(a)&&admitted(b)&&[a[0],a[1],b[0],b[1]].every(endpointOk);
}

/** Exact f64 enclosure of all four endpoint products. */
export function productEnclosure(a,b){
  const products=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];
  return {lo:Math.min(...products),hi:Math.max(...products)};
}

export function multiplyFastCases(randomCount=8192){
  const cases=[],add=(a,b)=>cases.push({a,b,fast:multiplyFastDomain(a,b)});
  const values=[0,-0,1,-1,2,-2,GATE_LO,-GATE_LO,GATE_HI,-GATE_HI,
    bitsFloat(floatBits(GATE_LO)-1),bitsFloat(floatBits(GATE_LO)+1),
    bitsFloat(floatBits(GATE_HI)-1),bitsFloat(floatBits(GATE_HI)+1),
    2**-126,2**-149,Math.fround(2**-60),Math.fround(2**60),
    Infinity,-Infinity,NaN,Math.fround(1.7014118e38),Math.fround(-1.7014118e38)];
  for(let i=0;i<values.length;i++)for(let j=0;j<values.length;j++){
    const x=values[i],y=values[j],z=values[(i+5)%values.length],w=values[(j+7)%values.length];
    add([x,x,1],[y,y,1]);
    add([Math.min(x,z),Math.max(x,z),1],[Math.min(y,w),Math.max(y,w),1]);
  }
  // Invalid / reversed on BOTH intervals, including signed-zero orderings.
  for(const badA of [[0,-0,1],[-0,0,1],[2,1,1],[0,1,0],[0,1,0xffffffff],[1,1,7]]){
    for(const badB of [[0,-0,1],[-0,0,1],[2,1,1],[0,1,0],[0,1,0xffffffff],[-4,7,1]]){
      add(badA,badB);add([-4,7,1],badA);add(badB,[-4,7,1]);
    }
  }
  // Unit factors and signed zeros against gated normals.
  for(const unit of [1,-1,0,-0])for(const v of [GATE_LO,-GATE_LO,GATE_HI,2,-2,Math.fround(0.5)]){
    add([unit,unit,1],[v,v,1]);add([v,v,1],[unit,unit,1]);
    add([unit,v<unit?unit:v,1],[v,Math.max(v,1),1]);
  }
  // Binade-crossing intervals around powers of two.
  for(const power of [-40,-12,-1,0,1,12,40]){
    const center=Math.fround(2**power),lo=bitsFloat(floatBits(center)-1),hi=bitsFloat(floatBits(center)+1);
    add([lo,hi,1],[-hi,-lo,1]);add([lo,hi,1],[lo,hi,1]);add([-hi,-lo,1],[0.5,2,1]);
  }
  let seed=0x4d3c2b1a;const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
  // Keep most random endpoints inside the documented gate so fast coverage stays >8k.
  const gated=()=>Math.fround((next()<.5?-1:1)*10**(-12+next()*24));
  const sparse=()=>Math.fround((next()<.5?-1:1)*10**(-20+next()*40));
  for(let i=0;i<randomCount;i++){
    const value=i%17===0?sparse:gated;
    const a0=value(),a1=i%3===0?a0:value(),b0=value(),b1=i%5===0?b0:value();
    add([Math.min(a0,a1),Math.max(a0,a1),1],[Math.min(b0,b1),Math.max(b0,b1),1]);
  }
  return cases;
}
