const buffer=new ArrayBuffer(4),u=new Uint32Array(buffer),f=new Float32Array(buffer);
export const floatBits=value=>{f[0]=value;return u[0];};
export const bitsFloat=bits=>{u[0]=bits;return f[0];};
const normal=value=>{const b=floatBits(value)&0x7fffffff;return b===0||(b>=0x00800000&&b<=0x7f7fffff);};
export function slabFastDomain(near,far,d){
  const admitted=i=>i[2]!==0&&normal(i[0])&&normal(i[1])&&i[0]<=i[1];
  const n=[...near.slice(0,2),...far.slice(0,2)];
  return admitted(near)&&admitted(far)&&d>=Math.fround(1e-8)&&d<=1&&
    n.every(v=>Math.abs(v)<=Math.fround(1e12)&&(v===0||Math.abs(v)>=Math.fround(1e-20)));
}
export function slabDivisionCases(randomCount=8192){
  const cases=[],add=(near,far,d)=>cases.push({near,far,denom:d,fast:slabFastDomain(near,far,d)});
  const values=[0,-0,1,-1,2,-2,Math.fround(1e-20),Math.fround(-1e-20),Math.fround(1e12),Math.fround(-1e12),
    bitsFloat(floatBits(1e-20)-1),bitsFloat(floatBits(1e12)+1),2**-126,2**-149,Infinity,NaN];
  const denoms=[0,-0,-1,1,bitsFloat(floatBits(1)-1),bitsFloat(floatBits(1)+1),2,.5,Math.fround(1e-8),bitsFloat(floatBits(1e-8)-1),2**-126,2**-149,Infinity,NaN];
  for(let i=0;i<values.length;i++)for(const d of denoms){
    const a=values[i],b=values[(i+3)%values.length];
    add([a,a,1],[b,b,1],d);add([Math.min(a,b),Math.max(a,b),1],[-2,4,7],d);
  }
  for(const near of [[0,-0,1],[-0,0,1],[2,1,1],[0,1,0],[0,1,0xffffffff]])for(const d of denoms)add(near,[-4,7,1],d);
  for(const far of [[2,1,1],[0,1,0],[0,-0,1],[-0,0,1]])for(const d of denoms)add([-4,7,1],far,d);
  for(const power of [-60,-20,-1,0,1,20,39])for(const d of [.5,1,bitsFloat(floatBits(1)-1)]){
    const center=Math.fround(2**power*d),lo=bitsFloat(floatBits(center)-1),hi=bitsFloat(floatBits(center)+1);
    add([lo,hi,1],[-hi,-lo,1],d);
  }
  let seed=0x2c9277b5;const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
  for(let i=0;i<randomCount;i++){
    const value=()=>Math.fround((next()<.5?-1:1)*10**(-18+next()*28));
    const a=value(),b=i%3===0?a:value(),c=value(),e=i%5===0?c:value();
    add([Math.min(a,b),Math.max(a,b),1],[Math.min(c,e),Math.max(c,e),1],Math.fround(10**(-8+next()*8)));
  }
  return cases;
}
