import test from 'node:test';
import assert from 'node:assert/strict';
import {parentGridBoundsWgsl as source} from '../shaders/webgpu/parent-grid-bounds.mjs';
import {f32IntervalCoreWgsl as core} from '../shaders/webgpu/f32-interval-core.mjs';
import {pointGridBoundsWgsl as point} from '../shaders/webgpu/point-grid-bounds.mjs';
import {heightEnvelopeQueryWgsl as query} from '../shaders/webgpu/height-envelope-query.mjs';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundParentGridHeight} from '../engine/world/parent-grid-height-envelope.mjs';
import * as f from '../engine/world/f32-coordinate-interval.mjs';

const P=x=>f.interval(x,x),Z=P(0);
const inside=(b,x)=>assert.ok(b.min<=x&&x<=b.max,`${x} not in ${JSON.stringify(b)}`);
const R=Math.fround;
// CPU reasoning of the corner+uniform-reserve design, not WGSL execution.
function blend(p,a,w){
  let result=null;
  for(const x of [p.min,p.max])for(const y of [a.min,a.max])for(const t of [w.min,w.max]){
    const c=f.add(f.mul(P(x),f.sub(P(1),P(t))),f.mul(P(y),P(t)));
    result=result?f.interval(Math.min(result.min,c.min),Math.max(result.max,c.max)):c;
  }
  const B=Math.max(Math.abs(p.min),Math.abs(p.max),Math.abs(a.min),Math.abs(a.max));
  const reserve=f.add(f.mul(P(B),P(2**-14)),f.mul(P(Math.max(1,B)),P(1024*2**-126)));
  return f.add(result,f.interval(-reserve.max,reserve.max));
}
const mix=(p,a,t)=>R(R(p*R(1-t))+R(a*t));

test('API has only declared shared dependencies and no binding/runtime entry',()=>{
  assert.match(source,/fn airParentGridHeightBounds\(coordinates:AirParentCoordinateBounds,parentBase:u32,fineBase:u32,fineEnabled:bool,fineTile:vec2u,budget:u32\)->vec2f/);
  assert.doesNotMatch(source,/@binding|@group|@compute|struct AirParentCoordinateBounds/);
  const declarations=[...source.matchAll(/\bfn (\w+)\(/g)].map(m=>m[1]);
  for(const [name] of source.matchAll(/\b(?:air\w+|heightEnvelopeRect)(?=\()/g))
    assert.ok(declarations.includes(name)||[core,point,query].some(s=>s.includes('fn '+name+'(')),name);
});

test('source admits periodic ERP/nonpolar ranges and fine ABI before index conversions',()=>{
  assert.match(source,/size\.x>4320u\|\|size\.y>2160u/);
  assert.match(source,/heightEnvelopes\[parentBase\+4u\]!=1u/);
  assert.match(source,/coordinates\.rawY\.x<0\.0\|\|coordinates\.rawY\.y>f32\(size\.y-1u\)/);
  assert.ok(source.indexOf('coordinates.x.x < -536870880.0')<source.indexOf('i32(floor(coordinates.x.x))'));
  assert.match(source,/fineTile\.x>71u\|\|fineTile\.y<1u\|\|fineTile\.y>33u/);
  assert.match(source,/fineBase\+2u\]!=602u\|\|heightEnvelopes\[fineBase\+3u\]!=602u/);
  assert.match(source,/cell\.z>600\.0\|\|cell\.w>600\.0/);
  assert.match(source,/let row=airIvMixRawRange\(raw\);\s*let height=airIvMixRawRange\(row\)/);
});

test('eight-corner blend and uniform magnitude reserve enclose rounded controls including full weights',()=>{
  let seed=81;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<120;i++){
    const pp=[R((random()-.5)*18000),R((random()-.5)*18000)].sort((a,b)=>a-b);
    const aa=[R((random()-.5)*18000),R((random()-.5)*18000)].sort((a,b)=>a-b);
    const ww=[R(random()),R(random())].sort((a,b)=>a-b);
    const b=blend(f.interval(...pp),f.interval(...aa),f.interval(...ww));
    for(const p of [pp[0],R((pp[0]+pp[1])/2),pp[1]])for(const a of aa)
      for(const w of [ww[0],R((ww[0]+ww[1])/2),ww[1]])inside(b,mix(p,a,w));
  }
  for(const w of [0,1]){
    const b=blend(P(8192),P(2**-13),P(w));inside(b,mix(8192,2**-13,w));
    assert.ok(b.max-b.min<2,'Full weight does not expand to independent parent/fine union');
  }
  assert.match(source,/pi<2u/);assert.match(source,/fi<2u/);assert.match(source,/wi<2u/);
  assert.match(source,/max\(max\(abs\(parent\.x\),abs\(parent\.y\)\),max\(abs\(fine\.x\),abs\(fine\.y\)\)\)/);
});

test('wrap/support/weight branches remain fail-closed without final clipping',()=>{
  assert.match(source,/wrap!=floor\(quotient\.y\)/);
  assert.match(source,/east\.y<=0\.0\|\|east\.x>=10\.0\|\|north\.y<=0\.0\|\|north\.x>=10\.0\)\{return coarse;/);
  assert.match(source,/east\.x<=0\.0\|\|east\.y>=10\.0\|\|north\.x<=0\.0\|\|north\.y>=10\.0\)\{return airIvInvalid/);
  assert.match(source,/airIvPointAxisWeight\(east,10\.0,0\.5\)/);
  assert.match(source,/all\(wx==vec2f\(1\.0\)\)&&all\(wy==vec2f\(1\.0\)\)\)\{weight=vec2f\(1\.0\)/);
  assert.match(source,/weight\.x<0\.0\|\|weight\.y>1\.0\)\{return airIvInvalid/);
  assert.doesNotMatch(source,/clamp\(weight|clamp\(height|clamp\(result/);
});

test('CPU parent/fine policy controls cover seam, polar unknown, outside, plateau and crossing',()=>{
  const parentGrid=buildHeightEnvelope({data:Float32Array.from({length:72*36},(_,i)=>R(100+Math.sin(i)*20)),width:72,height:36,periodicX:true});
  const fineGrid=buildHeightEnvelope({data:new Float32Array(602*602).fill(-200),width:602,height:602});
  const coord=(lon,lat,x=-.5,rawY=10)=>({status:'bounded',longitude:P(lon),latitude:P(lat),x:P(x),rawY:P(rawY),y:P(rawY),
    texels:{x0:Math.floor(x),x1:Math.floor(x)+2,y0:Math.floor(rawY),y1:Math.floor(rawY)+2}});
  const run=(c,fine=true)=>boundParentGridHeight({parentGrid,coordinates:c,northPole:0,southPole:0,
    ...(fine?{fineGrid,fineTile:[0,1]}:{})});
  assert.equal(run(coord(-175,80),false).status,'bounded');
  assert.equal(run(coord(-175,80,-.5,-.1),false).status,'unknown');
  const plateau=run(coord(-175,80));assert.equal(plateau.status,'bounded');inside(plateau.height,-200);
  assert.ok(plateau.height.max-plateau.height.min<1);
  assert.deepEqual(run(coord(179,80)),run(coord(179,80),false));
  assert.equal(run(coord(-180,80)).status,'unknown');
});
