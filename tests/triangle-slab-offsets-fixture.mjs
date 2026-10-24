import {floatBits,bitsFloat} from './triangle-slab-fixture.mjs';
export {floatBits,bitsFloat};
export function offsetsFastDomain(lo,hi,o){
  const normal=v=>{const n=floatBits(v)&0x7fffffff;return n===0||(n>=0x00800000&&n<0x7f800000);};
  return o[2]!==0&&o[0]<=o[1]&&normal(o[0])&&normal(o[1])&&[lo,hi,o[0],o[1]].every(v=>
    Math.abs(v)<=Math.fround(1e12)&&(v===0||Math.abs(v)>=Math.fround(1e-12)));
}
export function offsetsCases(randomCount=8192){
  const cases=[],add=(lo,hi,o)=>cases.push({lo,hi,o,fast:offsetsFastDomain(lo,hi,o)});
  const values=[0,-0,1,-1,2,-2,Math.fround(1e-12),Math.fround(-1e-12),Math.fround(1e12),Math.fround(-1e12),
    bitsFloat(floatBits(1e-12)-1),bitsFloat(floatBits(1e12)+1),2**-126,2**-149,Infinity,-Infinity,NaN,Math.fround(3e38)];
  for(const x of values)for(const y of values){add(x,y,[x,x,1]);add(x,x,[Math.min(x,y),Math.max(x,y),1]);}
  for(const lo of values)for(const o of [[2,1,1],[0,1,0],[0,-0,1],[-0,0,1],[-2,3,0xffffffff]])add(lo,-lo,o);
  for(const power of [-39,-12,-1,0,1,12,39]){
    const c=Math.fround(2**power),before=bitsFloat(floatBits(c)-1),after=bitsFloat(floatBits(c)+1);
    add(c,after,[before,after,1]);add(-c,-after,[-after,-before,1]);
  }
  let seed=0x369a5f2d;const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
  const value=()=>Math.fround((next()<.5?-1:1)*10**(-11+next()*22));
  for(let i=0;i<randomCount;i++){
    const a=value(),b=i%3===0?a:value(),lo=i%7===0?a:value(),hi=i%5===0?b:value();
    add(lo,hi,[Math.min(a,b),Math.max(a,b),1]);
  }
  return cases;
}
