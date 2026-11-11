import test from 'node:test';
import assert from 'node:assert/strict';
import {boundParentRayCoordinates as bound} from '../engine/world/parent-ray-coordinate-envelope.mjs';

const R = Math.fround, DEG = R(57.295779513082322865);
function fixture(up=[.3,.4,.8],extra={}) {
  const length=Math.hypot(...up);
  return {cameraPosition:[0,0,0],bodyCenter:up.map(x=>R(-x/length*6371000)),bodyRadius:6371000,cameraHeight:343,
    origin:[0,0,0],direction:[1,0,0],t0:0,t1:100,width:4320,height:2160,...extra};
}
function simulate(v,time,branch='native',ftz=false) {
  const input=x=>ftz&&Math.abs(x)<2**-126?0:x,round=x=>input(R(x));
  const add=(a,b)=>round(input(a)+input(b)),sub=(a,b)=>round(input(a)-input(b));
  const mul=(a,b)=>round(input(a)*input(b)),div=(a,b)=>round(input(a)/input(b));
  const dot=(a,b)=>add(add(mul(a[0],b[0]),mul(a[1],b[1])),mul(a[2],b[2]));
  const normalize=a=>{const length=round(Math.sqrt(input(dot(a,a))));return a.map(x=>div(x,length));};
  const up=normalize(v.cameraPosition.map((x,i)=>sub(x,v.bodyCenter[i])));
  const pos=v.origin.map((x,i)=>add(x,mul(v.direction[i],time))),d=pos.map((x,i)=>sub(x,v.cameraPosition[i]));
  const dir=normalize(up.map((x,i)=>add(mul(x,add(v.bodyRadius,v.cameraHeight)),d[i])));
  const y=Math.max(-1,Math.min(1,dir[1]));
  let angle=Math.asin(y);
  if(branch.startsWith('inherited'))angle=Math.atan2(y,round(Math.sqrt(input(sub(1,mul(y,y))))));
  if(branch==='absolute-low')angle-=6.81e-5;
  if(branch==='absolute-high')angle+=6.81e-5;
  if(branch==='inherited-low')angle-=Math.abs(angle)*2**-11;
  if(branch==='inherited-high')angle+=Math.abs(angle)*2**-11;
  const latitude=mul(round(angle),DEG),longitude=mul(round(Math.atan2(dir[0],dir[2])),DEG);
  let lonN=add(longitude,180);lonN=sub(lonN,mul(360,Math.floor(div(lonN,360))));if(lonN<0)lonN=add(lonN,360);
  const x=sub(mul(div(lonN,360),v.width),.5),rawY=sub(mul(div(sub(90,latitude),180),v.height),.5);
  return {latitude,longitude,x,rawY,y:Math.max(0,Math.min(v.height-1,rawY))};
}
function contains(result,value) {
  for(const name of ['latitude','longitude','x','rawY','y'])
    assert.ok(result[name].min<=value[name]&&value[name]<=result[name].max,`${name}: ${value[name]} outside ${JSON.stringify(result[name])}`);
  assert.ok(result.texels.x0<=Math.floor(value.x)&&result.texels.x1>Math.floor(value.x)+1);
  assert.ok(result.texels.y0<=Math.floor(value.y)&&result.texels.y1>Math.floor(value.y)+1);
}
let seed=0x746812;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}

test('seeded supported quadrants enclose native asin, inherited branch and both accuracy allowances',()=>{
  for(let i=0;i<100;i++) {
    const up=[(.2+random()*.4)*(i%2?-1:1),(.2+random()*.4)*(i%4<2?-1:1),.7+random()*.3];
    const camera=Array.from({length:3},()=>R((random()*2-1)*1000)),length=Math.hypot(...up),radius=R(1e5+random()*9.9e7);
    const t0=random()*1000,t1=t0+random()*1000;
    const v=fixture(up,{cameraPosition:camera,bodyCenter:camera.map((x,k)=>R(x-up[k]/length*radius)),bodyRadius:radius,
      cameraHeight:R(-10000+random()*20000),origin:camera.map(x=>R(x+(random()*2-1)*50)),
      direction:Array.from({length:3},()=>R(random()*2-1)),t0,t1,width:i%2?4320:2160,height:i%2?2160:1080});
    const result=bound(v);assert.equal(result.status,'bounded');assert.equal(result.gpuCertified,false);
    for(const fraction of [0,.5,1])for(const ftz of [false,true])
      for(const branch of ['native','absolute-low','absolute-high','inherited','inherited-low','inherited-high'])
        contains(result,simulate(v,R(t0+(t1-t0)*fraction),branch,ftz));
  }
});

test('asin inherited allowance is not replaced by the narrower absolute-error branch',()=>{
  const v=fixture([.3,.8,.5],{direction:[0,0,0],t0:0,t1:0}),result=bound(v);
  assert.equal(result.status,'bounded');
  const native=simulate(v,0),low=simulate(v,0,'inherited-low'),high=simulate(v,0,'inherited-high');
  assert.ok(high.latitude-native.latitude>6.81e-5*DEG);
  assert.ok(native.latitude-low.latitude>6.81e-5*DEG);
  contains(result,low);contains(result,high);
});

test('clamped ERP Y is distinct from rawY and neighbors include the upper row',()=>{
  for(const sign of [-1,1]) {
    const v=fixture([.1,.9*sign,.2],{height:2,direction:[0,0,0],t1:0}),result=bound(v);
    assert.equal(result.status,'bounded');contains(result,simulate(v,0));
    if(sign>0){assert.ok(result.rawY.max<0);assert.deepEqual(result.y,{min:0,max:0});}
    else {assert.ok(result.rawY.min>1);assert.deepEqual(result.y,{min:1,max:1});}
    assert.equal(result.texels.y1,Math.floor(result.y.max)+2);
  }
});

test('unsupported roots, poles, sign crossings and seam/back quadrants stay unknown, never empty',()=>{
  const cases=[fixture([0,0,1]),fixture([0,1,0]),fixture([.1,.1,-1]),fixture([0,.1,-1]),
    fixture([1,.1,0]),fixture([.01,1,.01]),fixture([.3,.4,.8],{bodyCenter:[0,0,0]}),
    fixture([.3,.4,.8],{origin:[R(3e38),0,0]})];
  for(const v of cases) {
    const result=bound(v);assert.equal(result.status,'unknown');assert.equal(result.texels,undefined);
    assert.equal(result.latitude,undefined);assert.equal(result.empty,undefined);assert.equal(result.gpuCertified,false);
  }
});

test('dense F32 inputs and supported dimensions/scalars are required',()=>{
  for(const extra of [{cameraPosition:new Array(3)},{origin:[.1,0,0]},{direction:[1,0]},{bodyCenter:[0,Infinity,0]},
    {bodyRadius:99999},{cameraHeight:10000001},{cameraHeight:.1},{t0:-1},{t0:2,t1:1},{t1:10000001},
    {width:1},{width:4321},{height:1},{height:2161},{width:2.5}])assert.throws(()=>bound(fixture(undefined,extra)),RangeError);
  assert.throws(()=>bound(),RangeError);
});

test('returned intervals and texels are immutable snapshots without input aliases',()=>{
  const v=fixture(),result=bound(v),snapshot=JSON.stringify(result);assert.equal(result.status,'bounded');
  assert.ok(Object.isFrozen(result));for(const name of ['latitude','longitude','x','rawY','y','texels'])assert.ok(Object.isFrozen(result[name]));
  assert.throws(()=>{result.texels.x0=-1;},TypeError);assert.throws(()=>{result.latitude.min=-90;},TypeError);
  v.origin.fill(900);v.bodyCenter.fill(0);bound(fixture([-.3,-.4,.8]));assert.equal(JSON.stringify(result),snapshot);
});
