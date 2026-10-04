/** Independent f64 oracle for exactly authored boundary starts; not the GPU algorithm. */
export function massCapBoundaryReference(input,anchor){
  const center=[...input.slice(0,3)],floor=input[3],ro=[...input.slice(4,7)],radius=input[7],
    rd=[...input.slice(8,11)],normal=[...input.slice(12,15)],dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const original=ro.map((v,i)=>v-center[i]);
  const oc=anchor?original.map(v=>v*radius/Math.hypot(...original)):original;
  if(anchor)oc.forEach((v,i)=>{ro[i]=center[i]+v;});
  const a=dot(rd,rd),b=dot(oc,rd),q=dot(oc,oc)-radius*radius;
  if(!(radius>0)||!(a>0))return {valid:false};
  const isFloor=normal[0]===0&&normal[1]===-1&&normal[2]===0;
  if(isFloor){
    if(ro[1]!==floor||!(q<0)||rd[1]===0)return {valid:false};
    if(rd[1]<0)return {valid:true,hit:false,startsInside:false};
  }else{
    if(Math.abs(q)>radius*radius*(anchor?1e-6:1e-12)||!(ro[1]>floor)||b===0
      ||Math.abs(Math.hypot(...normal)-1)>(anchor?2e-6:1e-12)
      ||oc.some((v,i)=>Math.abs(v/radius-normal[i])>(anchor?2e-6:1e-12)))return {valid:false};
    if(b>0)return {valid:true,hit:false,startsInside:false};
  }
  // Positive root of the f64 sphere quadratic, independently clipped by the floor.
  const disc=b*b-a*q;
  if(!(disc>0))return {valid:false};
  const sphere=(-b+Math.sqrt(disc))/a;
  const plane=rd[1]<0?((floor-center[1])-oc[1])/rd[1]:Infinity;
  const exit=Math.min(sphere,plane),p=ro.map((v,i)=>v+rd[i]*exit);
  if(!(exit>0))return {valid:false};
  return {valid:true,hit:true,startsInside:true,enter:0,exit,
    enterNormal:[0,0,0],exitNormal:plane<sphere?[0,-1,0]:p.map((v,i)=>(v-center[i])/radius)};
}

export function createMassCapBoundaryFixtures(){
  const cases=[],add=(name,center,floor,ro,radius,rd,normal,uncertain=false)=>
    cases.push({name,uncertain,input:new Float32Array([...center,floor,...ro,radius,...rd,0,...normal,0])});
  // Binary radii/coordinates are exact even after packing: no oracle snapping tolerance.
  for(const r of [2**-20,2**-8,2**-4,.5])for(const f of [0,-1,1]){
    const c=[0,f+2*r,0],top=[0,f+3*r,0];
    add(`sphere-in-${r}-${f}`,c,f,top,r,[0,-1,0],[0,1,0]);
    add(`sphere-out-${r}-${f}`,c,f,top,r,[0,1,0],[0,1,0]);
    add(`sphere-nonunit-${r}-${f}`,c,f,[r,c[1],0],r,[-2,0,0],[1,0,0]);
    const cap=[0,f,0];
    add(`cap-sphere-to-floor-${r}-${f}`,cap,f,[0,f+r,0],r,[0,-1,0],[0,1,0]);
    add(`floor-to-sphere-${r}-${f}`,cap,f,cap,r,[0,1,0],[0,-1,0]);
    add(`floor-out-${r}-${f}`,cap,f,cap,r,[0,-1,0],[0,-1,0]);
  }
  for(const [name,ro,rd,normal] of [
    ['sphere-tangent',[1,2,0],[0,1,0],[1,0,0]],
    ['floor-tangent',[0,0,0],[1,0,0],[0,-1,0]],
    ['corner',[1,0,0],[-1,1,0],[1,0,0]],
    ['forged-normal',[1,2,0],[-1,0,0],[0,1,0]],
    ['nonunit-normal',[1,2,0],[-1,0,0],[2,0,0]],
    ['misaligned-unit-normal',[1,2,0],[-1,0,0],[.9999995231628418,.0010000000474974513,0]],
    ['zero-ray',[1,2,0],[0,0,0],[1,0,0]],
  ]){
    const center=name.includes('floor')||name==='corner'?[0,0,0]:[0,2,0];
    add(name,center,0,ro,1,rd,normal,true);
  }
  add('not-boundary',[0,2,0],0,[0,2,0],1,[0,1,0],[0,1,0],true);
  add('wrong-floor',[0,0,0],0,[0,.25,0],1,[0,1,0],[0,-1,0],true);
  add('translated-radial-snap',[0,4095,0],4095.49755859375,[.8660264015197754,4095.5,0],1,
    [-1,-.00244140625,0],[.8660256862640381,.4999995827674866,0]);
  // Flag mathematical radial projection of packed inputs, never a backend-f32 anchor.
  cases.at(-1).anchor=[.8660256862640381,.4999995827674866,0];
  const s=2**-50;
  add('tiny-radial-snap',[0,0,0],.49755859375*s,[.8660264015197754*s,.5*s,0],s,
    [-1,-.00244140625,0],[.8660256862640381,.4999995827674866,0]);
  cases.at(-1).anchor=true;
  return cases;
}

export function validateMassCapBoundaryResult(fixture,result){
  const expected=massCapBoundaryReference(fixture.input,fixture.anchor);
  if(!(result instanceof Float32Array)||result.length!==16||!result.every(Number.isFinite)
    ||[3,6,7,11,15].some(i=>result[i]!==0))throw Error(`${fixture.name}: invalid output lanes`);
  if(fixture.uncertain||!expected.valid){if(result[0]!==0)throw Error(`${fixture.name}: invalid boundary accepted`);return;}
  if(result[0]!==1||result[1]!==Number(expected.hit)||result[2]!==Number(expected.startsInside))throw Error(`${fixture.name}: boundary flags disagree`);
  if(!expected.hit)return;
  for(const [lane,value] of [[4,expected.enter],[5,expected.exit]]){
    const ulp=value===0?2**-149:2**(Math.floor(Math.log2(Math.abs(value)))-23);
    if(Math.abs(result[lane]-value)>4*ulp)throw Error(`${fixture.name}: boundary root disagrees`);
  }
  for(const [offset,normal] of [[8,expected.enterNormal],[12,expected.exitNormal]]){
    if(normal.some((v,i)=>Math.abs(result[offset+i]-v)>2e-5))throw Error(`${fixture.name}: boundary normal disagrees`);
  }
}
