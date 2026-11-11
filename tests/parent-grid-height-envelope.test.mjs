import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundParentGridHeight as bound} from '../engine/world/parent-grid-height-envelope.mjs';

const R=Math.fround;
const parentData=Float32Array.from({length:16*8},(_,i)=>R(50+Math.sin(i)*20));
const fineData=Float32Array.from({length:602*602},(_,i)=>R(200+(i%602)/3+Math.floor(i/602)/7));
const parentGrid=buildHeightEnvelope({data:parentData,width:16,height:8,periodicX:true});
const fineGrid=buildHeightEnvelope({data:fineData,width:602,height:602});
function erp(lat,lon,w=16,h=8){
  let n=R(lon+180);n=R(n-R(360*Math.floor(R(n/360))));if(n<0)n=R(n+360);
  const x=R(R(R(n/360)*w)-.5),rawY=R(R(R(R(90-lat)/180)*h)-.5);
  return {x,rawY,y:Math.max(0,Math.min(h-1,rawY))};
}
function coordinates(lat0,lon0,lat1=lat0,lon1=lon0,w=16,h=8){
  const corners=[erp(lat0,lon0,w,h),erp(lat0,lon1,w,h),erp(lat1,lon0,w,h),erp(lat1,lon1,w,h)];
  const out={status:'bounded',latitude:{min:lat0,max:lat1},longitude:{min:lon0,max:lon1}};
  for(const key of ['x','rawY','y'])out[key]={min:Math.min(...corners.map(c=>c[key])),max:Math.max(...corners.map(c=>c[key]))};
  out.texels={x0:Math.floor(out.x.min),x1:Math.floor(out.x.max)+2,y0:Math.floor(out.y.min),y1:Math.floor(out.y.max)+2};
  return out;
}
const options=c=>({parentGrid,coordinates:c,northPole:-10,southPole:20});
const mix=(a,b,t)=>R(R(a*R(1-t))+R(b*t));
function bilinear(data,w,h,x,y,periodic){
  const ax=Math.floor(x),ay=Math.floor(y),fx=R(x-ax),fy=R(y-ay);
  const at=(ix,iy)=>data[Math.max(0,Math.min(h-1,iy))*w+(periodic?((ix%w)+w)%w:ix)];
  return mix(mix(at(ax,ay),at(ax+1,ay),fx),mix(at(ax,ay+1),at(ax+1,ay+1),fx),fy);
}
function simulate(lat,lon,tile=null){
  const c=erp(lat,lon),coarse=bilinear(parentData,16,8,c.x,c.y,true);
  if(tile===null)return coarse;
  let east=R(R(lon+180)-R(tile[0]*5));east=R(east-R(360*Math.floor(R(east/360))));
  const north=R(R(90-R(tile[1]*5))-lat);
  if(east<=0||east>=10||north<=0||north>=10)return coarse;
  const smooth=x=>{const t=Math.max(0,Math.min(1,R(Math.min(x,R(10-x))/.5)));return R(R(t*t)*R(3-R(2*t)));};
  const weight=R(smooth(east)*smooth(north));if(weight<=0)return coarse;
  const x=R(R(east*60)+.5),y=R(R(north*60)+.5);
  return mix(coarse,bilinear(fineData,602,602,x,y,false),weight);
}
const contains=(r,x)=>assert.ok(r.height.min<=x&&x<=r.height.max,`${x} outside ${JSON.stringify(r.height)}`);
let seed=0x198253;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}

test('coarse interior bilinear bounds enclose seeded F32 weighted-row samples',()=>{
  for(let i=0;i<150;i++){
    const lat=R(random()*80-40),lon=R(random()*160-80),lat1=R(lat+random()),lon1=R(lon+random());
    const r=bound(options(coordinates(lat,lon,lat1,lon1)));assert.equal(r.status,'bounded');assert.ok(r.nodesVisited>0);
    for(const a of [lat,R((lat+lat1)/2),lat1])for(const b of [lon,R((lon+lon1)/2),lon1])contains(r,simulate(a,b));
  }
});

test('fine interior plateaus and active transitions remain bounded with rounded interpolation',()=>{
  const tile=[37,16];
  for(let i=0;i<60;i++){
    const lat=R(2+random()*5),lon=R(7+random()*5),c=coordinates(lat,lon,R(lat+.1),R(lon+.1));
    const r=bound({...options(c),fineGrid,fineTile:tile});assert.equal(r.status,'bounded');
    for(const a of [lat,c.latitude.max])for(const b of [lon,c.longitude.max])contains(r,simulate(a,b,tile));
    assert.ok(r.height.min>100,'Plateau must select actual fine heights, not silently coarse');
  }
  const c=coordinates(5,5.25),r=bound({...options(c),fineGrid,fineTile:tile});
  assert.equal(r.status,'bounded');contains(r,simulate(5,5.25,tile));
  assert.ok(simulate(5,5.25,tile)>simulate(5,5.25));
});

test('certified wrapped/outside fine support returns exactly the coarse envelope without querying fine',()=>{
  for(const [lat,lon,tile]of [[5,45,[71,16]],[11,10,[37,16]],[-1,10,[37,16]]]){
    const o=options(coordinates(lat,lon)),base=bound(o),withFine=bound({...o,fineGrid,fineTile:tile});
    assert.deepEqual(withFine,base);contains(withFine,simulate(lat,lon,tile));
  }
});

test('support crossings, wrap uncertainty, polynomial overshoot and polar branches are unknown',()=>{
  const fine={fineGrid,fineTile:[37,16]};
  for(const c of [coordinates(5,14.9,5,15.1),coordinates(-.1,10,.1,10),coordinates(5,4.9,5,5.1),coordinates(5,5.45,5,5.55)]){
    const r=bound({...options(c),...fine});assert.equal(r.status,'unknown');assert.equal(r.height,undefined);
  }
  for(const c of [coordinates(89,10),coordinates(-89,10),coordinates(78,10,80,10)]){
    const r=bound(options(c));assert.equal(r.status,'unknown');assert.match(r.reason,/polar/);
  }
  assert.equal(bound(options({status:'unknown',reason:'test'})).status,'unknown');
});

test('texel/clamped-Y tampering and unsupported queried heights fail closed',()=>{
  const c=coordinates(5,10);c.texels.x1--;
  assert.equal(bound(options(c)).status,'unknown');
  const c2=coordinates(5,10);c2.y.max++;
  assert.equal(bound(options(c2)).status,'unknown');
  for(const value of [13000,12000,-12000]){
    const grid=buildHeightEnvelope({data:new Float32Array(128).fill(value),width:16,height:8,periodicX:true});
    assert.equal(bound({...options(coordinates(5,10)),parentGrid:grid}).status,'unknown');
  }
});

test('producer ABI, immutable grid metadata and required pole metadata reject malformed inputs',()=>{
  const good=options(coordinates(5,10));
  for(const extra of [{parentGrid:{...parentGrid}},{parentGrid:Object.freeze({...parentGrid,periodicX:false})},
    {northPole:undefined},{southPole:.1},{northPole:12001},{southPole:NaN},{fineTile:[37,16]},
    {fineGrid},{fineGrid,fineTile:[72,16]},{fineGrid,fineTile:[37,0]},{fineGrid,fineTile:[37,34]},
    {fineGrid,fineTile:[37,1.5]},{fineGrid,fineTile:new Array(2)},
    {fineGrid:parentGrid,fineTile:[37,16]}])assert.throws(()=>bound({...good,...extra}),RangeError);
  assert.throws(()=>bound({...good,coordinates:{status:'bounded'}}),RangeError);
  assert.throws(()=>bound(),RangeError);
});

test('input grid copies and frozen height snapshots do not leak mutation or subsequent-call state',()=>{
  const data=parentData.slice(),grid=buildHeightEnvelope({data,width:16,height:8,periodicX:true});
  const c=coordinates(5,10),r=bound({...options(c),parentGrid:grid}),snapshot=JSON.stringify(r);
  data.fill(9999);c.x.min=0;c.texels.x0=0;bound({...options(coordinates(5,5.25)),fineGrid,fineTile:[37,16]});
  assert.equal(JSON.stringify(r),snapshot);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.height));
  assert.throws(()=>{r.height.min=-12000;},TypeError);assert.equal(r.gpuCertified,false);
});
