import test from 'node:test';
import assert from 'node:assert/strict';
import {boundRadialAltitude as bound} from '../engine/world/radial-altitude-envelope.mjs';

const R = Math.fround;
const fixture = extra => ({cameraPosition:[0,0,0],bodyCenter:[0,-6371000,0],bodyRadius:6371000,
  cameraHeight:0,origin:[0,0,0],direction:[0,0,0],t0:0,t1:1,...extra});
function simulate(v, time, ftz=false, order=[0,1,2]) {
  const input = n => ftz && Math.abs(n)<2**-126 ? 0 : n;
  const round = n => input(R(n));
  const add = (a,b) => round(input(a)+input(b));
  const sub = (a,b) => round(input(a)-input(b));
  const mul = (a,b) => round(input(a)*input(b));
  const div = (a,b) => round(input(a)/input(b));
  const sqrt = n => round(Math.sqrt(input(n)));
  const dot = (a,b) => {const p=order.map(i=>mul(a[i],b[i]));return add(add(p[0],p[1]),p[2]);};
  const radial=v.cameraPosition.map((x,i)=>sub(x,v.bodyCenter[i])),length=sqrt(dot(radial,radial));
  const up=radial.map(x=>div(x,length));
  const pos=v.origin.map((x,i)=>add(x,mul(v.direction[i],time)));
  const d=pos.map((x,i)=>sub(x,v.cameraPosition[i])),vertical=dot(d,up);
  const tangent=d.map((x,i)=>sub(x,mul(up[i],vertical))),camH=add(v.cameraHeight,vertical),tt=dot(tangent,tangent);
  return div(add(mul(camH,add(mul(2,v.bodyRadius),camH)),tt),add(sqrt(add(mul(add(v.bodyRadius,camH),add(v.bodyRadius,camH)),tt)),v.bodyRadius));
}
const contains = (result, value) => assert.ok(Number.isFinite(value) && result.altitude.min<=value && value<=result.altitude.max,
  `${value} outside [${result.altitude.min},${result.altitude.max}]`);
let seed=0x198261;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}

test('zero, below-datum, radial, tangent and distant fixtures enclose canonical F32 evaluations',()=>{
  const fixtures=[fixture(),fixture({cameraHeight:-12000}),fixture({cameraHeight:-1}),
    fixture({origin:[0,10,0],direction:[0,1,0],t0:0,t1:1000}),
    fixture({cameraHeight:343,origin:[110,92,-39],direction:[1,0,0],t0:.01,t1:10000}),
    fixture({cameraHeight:1e7,direction:[1,0,0],t0:1e6,t1:1e7}),
    fixture({direction:[2**-149,0,0],t0:0,t1:1})];
  for(const v of fixtures) {
    const result=bound(v);assert.equal(result.status,'bounded');assert.equal(result.gpuCertified,false);
    for(const fraction of [0,.13,.5,.81,1])for(const ftz of [false,true])
      contains(result,simulate(v,R(v.t0+(v.t1-v.t0)*fraction),ftz));
  }
  contains(bound(fixtures[0]),0);contains(bound(fixtures[1]),-12000);
  assert.ok(simulate(fixtures[4],10000)>343);
});

test('seeded F32 directions and translated camera/body frames enclose varied dot accumulation orders',()=>{
  const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  for(let i=0;i<120;i++) {
    const camera=Array.from({length:3},()=>R((random()*2-1)*1000));
    const axis=Array.from({length:3},()=>random()*2-1),length=Math.hypot(...axis),radius=R(1e5+random()*9.9e7);
    const height=R(-12000+random()*12000),t0=random()*10000,t1=t0+random()*500;
    const v=fixture({cameraPosition:camera,bodyCenter:camera.map((c,k)=>R(c-axis[k]/length*radius)),bodyRadius:radius,
      cameraHeight:height,origin:camera.map(c=>R(c+(random()*2-1)*100)),direction:axis.map(x=>R(x/length)),t0,t1});
    const result=bound(v);assert.equal(result.status,'bounded');
    for(const fraction of [0,.2,.5,.9,1])for(const order of orders)for(const ftz of [false,true])
      contains(result,simulate(v,R(t0+(t1-t0)*fraction),ftz,order));
  }
});

test('normal-domain inverseSqrt-plus-multiply normalization variants remain enclosed',()=>{
  const bits=new DataView(new ArrayBuffer(4));
  const neighbor=(value,up)=>{
    if(value===0)return up?2**-149:-(2**-149);
    bits.setFloat32(0,value);
    bits.setUint32(0,bits.getUint32(0)+((value>0)===up?1:-1));
    return bits.getFloat32(0);
  };
  // Bounded CPU variants, not a claim about any compiler's actual lowering.
  function inverseNormalize(v,time,ulps,mode,ftz){
    const input=x=>ftz&&Math.abs(x)<2**-126?0:x;
    const round=x=>{
      let value=R(x);
      if(mode==='up'&&value<x)value=neighbor(value,true);
      if(mode==='down'&&value>x)value=neighbor(value,false);
      return input(value);
    };
    const add=(a,b)=>round(input(a)+input(b)),sub=(a,b)=>round(input(a)-input(b));
    const mul=(a,b)=>round(input(a)*input(b)),div=(a,b)=>round(input(a)/input(b));
    const dot=(a,b)=>add(add(mul(a[0],b[0]),mul(a[1],b[1])),mul(a[2],b[2]));
    const radial=v.cameraPosition.map((x,i)=>sub(x,v.bodyCenter[i])),squared=dot(radial,radial);
    assert.ok(Number.isFinite(squared)&&squared>=2**-126);
    const inverse=R(1/Math.sqrt(squared));
    assert.ok(Number.isFinite(inverse)&&inverse>=2**-126);
    bits.setFloat32(0,inverse);bits.setUint32(0,bits.getUint32(0)+ulps);
    const perturbed=bits.getFloat32(0),up=radial.map(x=>mul(x,perturbed));
    const pos=v.origin.map((x,i)=>add(x,mul(v.direction[i],time)));
    const d=pos.map((x,i)=>sub(x,v.cameraPosition[i])),vertical=dot(d,up);
    const tangent=d.map((x,i)=>sub(x,mul(up[i],vertical))),camH=add(v.cameraHeight,vertical),tt=dot(tangent,tangent);
    const radiusPlusHeight=add(v.bodyRadius,camH);
    const numerator=add(mul(camH,add(mul(2,v.bodyRadius),camH)),tt);
    const denominator=add(round(Math.sqrt(input(add(mul(radiusPlusHeight,radiusPlusHeight),tt)))),v.bodyRadius);
    return div(numerator,denominator);
  }
  for(let i=0;i<80;i++){
    const axis=Array.from({length:3},()=>random()*2-1),camera=Array.from({length:3},()=>R((random()*2-1)*1000));
    if(i%8===0){axis[0]=2**-149;camera[0]=0;}
    const length=Math.hypot(...axis),radius=R(1e5+random()*9.9e7),height=R(-12000+random()*10012000);
    const t0=random()*10000,t1=t0+random()*1000;
    const v=fixture({cameraPosition:camera,bodyCenter:camera.map((x,k)=>R(x-axis[k]/length*(radius+height))),
      bodyRadius:radius,cameraHeight:height,origin:camera.map(x=>R(x+(random()*2-1)*100)),
      direction:axis.map(x=>R(x/length)),t0,t1});
    const result=bound(v);assert.equal(result.status,'bounded');
    for(const fraction of [0,.5,1])for(const ulps of [-2,-1,0,1,2])
      for(const mode of ['nearest','up','down'])for(const ftz of [false,true])
        contains(result,inverseNormalize(v,R(t0+(t1-t0)*fraction),ulps,mode,ftz));
  }
});

test('unsupported zero-normal, center-root and overflow domains return unknown with no altitude',()=>{
  for(const v of [fixture({bodyCenter:[0,0,0]}),fixture({bodyRadius:1e5,bodyCenter:[0,-1e5,0],origin:[0,-1e5,0]}),
    fixture({origin:[R(3e38),R(3e38),0]})]) {
    const result=bound(v);assert.equal(result.status,'unknown');assert.equal(result.altitude,undefined);
    assert.equal(result.empty,undefined);assert.equal(result.gpuCertified,false);
  }
});

test('validation requires dense actual F32 inputs and bounded scalar/segment metadata',()=>{
  for(const extra of [{cameraPosition:[.1,0,0]},{bodyCenter:new Array(3)},{origin:[0,0]},{direction:[0,Infinity,0]},
    {bodyRadius:99999},{bodyRadius:R(1e8)+8},{bodyRadius:100000.1},{cameraHeight:-12001},{cameraHeight:10000001},
    {cameraHeight:.1},{t0:-1},{t0:2,t1:1},{t1:10000001},{t1:NaN}])
    assert.throws(()=>bound(fixture(extra)),RangeError);
  assert.throws(()=>bound(),RangeError);
});

test('bounds are immutable snapshots with no caller-array or subsequent-call aliasing',()=>{
  const v=fixture({origin:[1,2,3],direction:[1,0,0]}),result=bound(v),snapshot=JSON.stringify(result);
  assert.equal(result.status,'bounded');assert.ok(Object.isFrozen(result));assert.ok(Object.isFrozen(result.altitude));
  assert.throws(()=>{result.altitude.min=-1e20;},TypeError);
  v.cameraPosition.fill(99);v.origin.fill(88);v.direction.fill(0);bound(fixture({cameraHeight:100}));
  assert.equal(JSON.stringify(result),snapshot);
});
