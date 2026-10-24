import {floatBits,bitsFloat} from './triangle-slab-fixture.mjs';
export {floatBits,bitsFloat};

/** Independent inverse with exact seams, never a replacement historical hash. */
export function restorePreparedQuery(source){
  for(const [before,after] of [
    ['\n  let boxRay=trianglePrepareBoxRay(origin,direction);',''],
    ['triangleIBoxPrepared(boxRay,node.lo,node.hi,tMax)','triangleIBox(origin,direction,node.lo,node.hi,tMax)'],
    ['triangleIBoxPrepared(boxRay,lo,hi,tMax)','triangleIBox(origin,direction,lo,hi,tMax)'],
  ]){
    if(source.split(before).length!==2)throw Error('prepared query inverse seam');
    source=source.replace(before,after);
  }
  return source;
}

export function preparedBoxCases(randomCount=8192){
  const cases=[],add=(o,d,lo,hi,tMax=32,expected)=>cases.push({o,d,lo,hi,tMax,expected});
  const point=v=>[v,v,1],base=()=>[point(0),point(0),point(0)];
  add([point(0),[0,1,0],point(0)],[0,0,0],[1,-1,-1],[2,1,1],32,0);
  add([[0,1,0],point(0),point(0)],[0,0,0],[1,-1,-1],[2,1,1],32,1);
  const values=[0,-0,1,-1,.5,-.5,2,-2,2**-149,-(2**-149),2**-126,-(2**-126),Infinity,-Infinity,NaN];
  for(let axis=0;axis<3;axis++)for(const v of values){
    for(const valid of [0,1,7,0xffffffff]){
      const o=base();o[axis]=[v,v,valid];const d=[.5,-.25,1];
      add(o,d,[-1,-2,-3],[3,2,1]);
      const q=base();const e=[.5,-.25,1];e[axis]=v;add(q,e,[-1,-2,-3],[3,2,1]);
      const b=[-1,-2,-3],c=[3,2,1];b[axis]=v;add(base(),d,b,c);
    }
  }
  for(let axis=0;axis<3;axis++)for(const v of values){
    const o=base();o[axis]=[2,1,1];const d=[-1,.5,0];d[(axis+1)%3]=v;
    add(o,d,[-2,-2,-2],[2,2,2]);
  }
  let seed=0x54e64e23;const next=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
  const value=()=>Math.fround((next()<.5?-1:1)*10**(-11+next()*17));
  for(let i=0;i<randomCount;i++){
    const o=[],d=[],lo=[],hi=[];
    for(let axis=0;axis<3;axis++){
      const a=value(),b=i%5===0?a:value(),c=value(),e=value();
      o.push([Math.min(a,b),Math.max(a,b),i%11===0?7:1]);
      d.push(i%17===0?0:Math.fround(next()*2-1));lo.push(Math.min(c,e));hi.push(Math.max(c,e));
    }
    add(o,d,lo,hi,Math.fround(1+next()*1000));
  }
  return cases;
}
