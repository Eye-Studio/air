// Every finite packed f32 is an integer multiple of 2^-149. BigInt preserves
// residual signs even when f64 addition would discard a tiny squared term.
function packedInteger(value){
  const bytes=new ArrayBuffer(4),view=new DataView(bytes);
  view.setFloat32(0,value,true);
  const bits=view.getUint32(0,true),exponent=(bits>>>23)&255;
  const significand=BigInt((bits&0x7fffff)|(exponent?0x800000:0));
  const magnitude=significand<<BigInt(exponent?exponent-1:0);
  return bits>>>31?-magnitude:magnitude;
}
/** Independent exact dyadic membership of the packed sphere and closed floor. */
export function massCapSideReference(input){
  const packed=Float32Array.from(input);
  const c=[...packed.slice(0,3)],floor=packed[3],p=[...packed.slice(4,7)],radius=packed[7],d=[...packed.slice(8,11)];
  if(![...c,floor,...p,radius,...d].every(Number.isFinite)||radius<=0||radius>1
    ||[...c,floor,...p].some(v=>Math.abs(v)>4096)||d.every(v=>v===0))return -1;
  if(p[1]<floor||(p[1]===floor&&d[1]<0))return 0;
  const delta=p.map((v,i)=>packedInteger(v)-packedInteger(c[i]));
  const r=packedInteger(radius);
  const q=delta.reduce((sum,v)=>sum+v*v,0n)-r*r;
  if(q<0n)return 1;if(q>0n)return 0;
  // A tangent leaves a sphere immediately because the quadratic term is positive.
  return delta.reduce((sum,v,i)=>sum+v*packedInteger(d[i]),0n)<0n?1:0;
}
export function createMassCapSideFixtures(){
  const fixtures=[];
  const add=(name,c,f,p,r,d)=>{
    const input=new Float32Array([...c,f,...p,r,...d,0]);
    fixtures.push({name,input,expected:massCapSideReference(input)});
  };
  for(const r of [2**-20,2**-8,.5])for(const c of [[0,0,0],...(r>=2**-8?[[128,-1,32]]:[])]){
    const f=c[1],side=[c[0]+r,c[1],c[2]],center=[...c];
    for(const [name,d] of [['floor-in',[0,1,0]],['floor-out',[0,-1,0]],['floor-along',[1,0,0]]])add(`${name}-${r}-${c[0]}`,c,f,center,r,d);
    for(const [name,d] of [['rim-in',[-1,1,0]],['rim-out',[-1,-1,0]],['rim-along',[-1,0,0]],['rim-tangent',[0,1,0]]])add(`${name}-${r}-${c[0]}`,c,f,side,r,d);
    for(const [name,d] of [['sphere-in',[-1,0,0]],['sphere-out',[1,0,0]],['sphere-tangent',[0,1,0]]])add(`${name}-${r}-${c[0]}`,c,f-2*r,side,r,d);
    add(`outside-${r}-${c[0]}`,c,f,[c[0]+2*r,c[1],c[2]],r,[-1,0,0]);
    add(`below-floor-${r}-${c[0]}`,c,f,[c[0],c[1]-r/2,c[2]],r,[0,1,0]);
  }
  add('zero-direction',[0,0,0],0,[0,0,0],.5,[0,0,0]);
  add('negative-radius',[0,0,0],0,[0,0,0],-.5,[1,0,0]);
  add('exact-nonaxis-boundary',[0,0,0],-1,[.375,.5,0],.625,[-1,0,0]);
  add('rounded-false-boundary',[0,0,0],-1,[.6,.8,0],1,[-1,0,0]);
  fixtures.at(-1).mathematicalSide=fixtures.at(-1).expected;
  fixtures.at(-1).expected=-1;fixtures.at(-1).uncertain=true;
  const uncertain=(name,c,p,r,d)=>{
    add(name,c,-1,p,r,d);
    const fixture=fixtures.at(-1);fixture.mathematicalSide=fixture.expected;
    fixture.expected=-1;fixture.uncertain=true;
  };
  uncertain('ftz-offset-residual',[0,2**-126,0],[1,2**-126+2**-149,0],1,[-1,0,0]);
  uncertain('tiny-squared-residual',[0,0,0],[1,2**-30,0],1,[-1,0,0]);
  uncertain('tiny-negative-boundary-dot',[0,0,0],[.25,.5,.5],.75,[1,-(2**-60),-.5]);
  return fixtures;
}
