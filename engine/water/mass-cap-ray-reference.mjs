/** Independent double precision sphere/plane interval for packed f32 inputs. */
export function massCapRayReference(record){
  if(!(record instanceof Float32Array)||record.length!==16||!record.every(Number.isFinite))throw TypeError('finite ray record required');
  const center=[...record.slice(0,3)],floor=record[3],ro=[...record.slice(4,7)],radius=record[7],
    rd=[...record.slice(8,11)],tMin=record[11],tMax=record[12];
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const a=dot(rd,rd);
  if(!(radius>0&&radius<=1)||!(a>0)||!(tMin<tMax)
    ||[...center,...ro,floor].some(v=>Math.abs(v)>4096))return {valid:false};
  const oc=ro.map((v,i)=>v-center[i]);
  const at=t=>oc.map((v,i)=>v+rd[i]*t);
  const p=at(tMin),startsInside=dot(p,p)<=radius*radius&&ro[1]+rd[1]*tMin>=floor;
  const b=dot(oc,rd),middle=-b/a;
  const closest=at(middle),disc=radius*radius-dot(closest,closest);
  const miss={valid:true,hit:false,startsInside,enter:0,exit:0,enterNormal:[0,0,0],exitNormal:[0,0,0]};
  if(disc<=0)return miss;
  const half=Math.sqrt(disc/a),sphereLo=middle-half,sphereHi=middle+half;
  let lo=sphereLo,hi=sphereHi,floorTime=null;
  if(rd[1]===0){if(ro[1]<floor)return miss;}
  else{floorTime=(floor-ro[1])/rd[1];if(rd[1]>0)lo=Math.max(lo,floorTime);else hi=Math.min(hi,floorTime);}
  const enter=Math.max(lo,tMin),exit=Math.min(hi,tMax);
  if(!(enter<exit))return miss;
  const normal=(t,isEnter)=>t===(isEnter?tMin:tMax)?[0,0,0]:
    t===floorTime?[0,-1,0]:at(t).map(v=>v/radius);
  return {valid:true,hit:true,startsInside,enter,exit,enterNormal:normal(enter,true),exitNormal:normal(exit,false)};
}

export function createMassCapRayFixtures(){
  const cases=[];
  const add=(name,center,floor,radius,ro,rd,tMin=0,tMax=100,uncertain=false)=>
    cases.push({name,uncertain,input:new Float32Array([...center,floor,...ro,radius,...rd,tMin,tMax,0,0,0])});
  const observedCenter=[-.114087775349617,-.006399999838322401,.04530739039182663];
  const observedOrigin=[.18000000715255737,.1599999964237213,.2199999988079071];
  const observedDirection=[-.7652835249900818,-.44768500328063965,-.46251407265663147];
  for(const speed of [.5,1,2])add(`observed-near-tangent-miss-${speed}`,observedCenter,-.009999999776482582,
    .005059819668531418,observedOrigin,observedDirection.map(v=>v*speed),0,1);
  add('observed-near-tangent-hit',observedCenter,-1,.0050601,
    observedOrigin,observedDirection,0,1,true);
  add('compensation-cross-cancellation-hit',[.001,.001,0],-4096,.005,[-4096,-4096,-4096],[1,1,1],0,5000,true);
  add('compensation-out-of-band-radius-small',[0,0,0],-1,1e-5,[2,0,0],[0,0,1]);
  add('compensation-out-of-band-center-small',[1e-5,0,0],-1,.005,[2,0,0],[0,0,1]);
  add('compensation-out-of-band-origin-small',[0,0,0],-1,.005,[2,1e-5,0],[0,0,1]);
  add('compensation-out-of-band-direction-small',[0,0,0],-1,.005,[2,0,0],[1e-5,0,1]);
  add('compensation-band-radius-edge',[0,0,0],-1,1e-4,[2,0,0],[0,0,1]);
  add('compensation-band-position-edge',[0,0,0],-1,.005,[4096,0,0],[0,0,1]);
  for(const radius of [.000001,.005,.02,.5]){
    for(const speed of [.1,1,3]){
      const c=[0,radius/2,0];
      add(`sphere-${radius}-${speed}`,c,0,radius,[0,c[1],-3*radius],[0,0,speed]);
      add(`floor-entry-${radius}-${speed}`,c,0,radius,[0,-3*radius,0],[0,speed,0]);
      add(`floor-exit-${radius}-${speed}`,c,0,radius,[0,3*radius,0],[0,-speed,0]);
      add(`inside-${radius}-${speed}`,c,0,radius,c,[speed,0,0]);
      add(`miss-${radius}-${speed}`,c,0,radius,[2*radius,c[1],-3*radius],[0,0,speed]);
      add(`under-floor-${radius}-${speed}`,c,0,radius,[0,-radius,-3*radius],[0,0,speed]);
    }
  }
  for(const radius of [.005,.02]){
    add(`distant-${radius}`,[0,.01,0],-1,radius,[0,.01,-4096],[0,0,1],0,4096.5);
    add(`translated-${radius}`,[4095,2,-3],1,radius,[4095,2,-3.1],[0,0,1]);
    add(`distant-oblique-${radius}`,[0,.01,0],-1,radius,[-2896,.01,-2896],[1,0,1],0,4000);
  }
  add('unresolvable-distant-microdrop',[0,.01,0],-1,.000001,[0,.01,-4096],[0,0,1],0,4096.5,true);
  add('artificial-both',[0,.01,0],0,.02,[0,.01,-.05],[0,0,1],.04,.06);
  add('oblique',[0,.01,0],0,.02,[-.06,.01,-.06],[1,0,1]);
  add('oblique-miss',[0,.01,0],0,.02,[1,1,1],[1,1,1]);
  add('tangent',[0,.02,0],0,.02,[.02,.02,-.05],[0,0,1],0,1,true);
  add('zero-direction',[0,.01,0],0,.02,[0,.01,-.05],[0,0,0]);
  add('negative-radius',[0,.01,0],0,-1,[0,.01,-.05],[0,0,1]);
  add('collapsed-clip',[0,.01,0],0,.02,[0,.01,-.05],[0,0,1],1,1);
  add('root-rounded-to-clip',[0,.25,0],0,.5,[0,.25,-1.5],[0,0,.1],0,10,true);
  add('review-distant-clip',[0,0,0],-1,.005,[0,0,-4096],[0,0,1],0,4095.9951171875,true);
  add('review-floor-collapse',[0,0,0],Math.fround(.005)-2**-31,.005,[0,-4096,0],[0,1,0],0,4097,true);
  add('review-start-boundary',[0,0,0],-1,1,[1,.0001,0],[-1,0,0],0,3,true);
  add('subnormal-direction',[0,.01,0],0,.02,[0,.01,-.05],[0,0,1e-40],0,100,true);
  add('review-positive-false-overlap',[0,0,0],-1,1,[.9999961853027344,0,-.009999999776482582],
    [0,0,1],0,.007237864192575216,true);
  const n=2**-126;
  add('review-floor-subtraction-underflow',[0,0,0],1.5*n,1,[-1.25,n,0],[1,n,0],0,.375,true);
  for(const radius of [.000001,.005,.02])for(let i=0;i<12;i++){
    const angle=i*Math.PI/6,center=[.007,-.01,.008];
    add(`contact-cap-${radius}-${i}`,center,-.01,radius,[center[0],center[1]+3*radius,center[2]],
      [Math.cos(angle)*.25,-1,Math.sin(angle)*.25]);
  }
  return cases;
}

export function validateMassCapRayResult(fixture,value){
  if(!(value instanceof Float32Array)||value.length!==16||!value.every(Number.isFinite))throw Error(`${fixture.name}: invalid output`);
  const expected=massCapRayReference(fixture.input);
  if(!expected.valid||fixture.uncertain){
    if(!value.every(v=>v===0))throw Error(`${fixture.name}: uncertain/invalid ray accepted`);
    return;
  }
  if(value[0]!==1||value[1]!==Number(expected.hit)||value[2]!==Number(expected.startsInside))throw Error(`${fixture.name}: classification mismatch ${[...value.slice(0,3)]}`);
  for(const i of [3,6,7,11,15])if(value[i]!==0)throw Error(`${fixture.name}: reserved output lane`);
  if(!expected.hit){
    if(!value.slice(4).every(v=>v===0))throw Error(`${fixture.name}: miss contains roots/normals`);
    return;
  }
  for(const [index,root] of [[4,expected.enter],[5,expected.exit]]){
    const ulp=root===0?2**-149:2**(Math.floor(Math.log2(Math.abs(root)))-23);
    const tolerance=Math.max(1e-12,4*ulp);
    if(Math.abs(value[index]-root)>tolerance)throw Error(`${fixture.name}: root${index} mismatch ${value[index]} != ${root}`);
  }
  for(const [offset,normal] of [[8,expected.enterNormal],[12,expected.exitNormal]]){
    for(let i=0;i<3;i++)if(Math.abs(value[offset+i]-normal[i])>2e-4)throw Error(`${fixture.name}: normal mismatch`);
  }
}
