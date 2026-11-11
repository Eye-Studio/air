import test from 'node:test';
import assert from 'node:assert/strict';
import {boundPointActorMask as bound} from '../engine/world/point-actor-mask-envelope.mjs';

const coordinates = (x0, y0, x1=x0, y1=y0) => ({status:'bounded',x:{min:x0,max:x1},y:{min:y0,max:y1}});
const evaluate = c => bound({coordinates:c,width:33,height:29,moatCells:8});
const R = Math.fround;
function simulate(x,y,w=33,h=29,moat=8) {
  const outside=(v,last)=>Math.min(Math.max(-v,R(v-last),0),moat);
  const dx=outside(x,w-1),dy=outside(y,h-1);
  const length=R(Math.sqrt(R(R(dx*dx)+R(dy*dy))));
  const t=Math.max(0,Math.min(1,R(length/moat)));
  return R(R(t*t)*R(3-R(2*t)));
}
const contains = (r,v) => assert.ok(r.mask.min<=v&&v<=r.mask.max,
  `${v} outside [${r.mask.min},${r.mask.max}]`);
let seed=0x728195;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}

test('inside including boundary is exact mask zero; two far clamped axes certify one',()=>{
  assert.deepEqual(evaluate(coordinates(0,0,32,28)),{status:'bounded',mask:{min:0,max:0},compositionAdmissible:true,gpuCertified:false});
  for(const c of [coordinates(0,28),coordinates(32,0),coordinates(16,14)])
    assert.deepEqual(evaluate(c).mask,{min:0,max:0});
  for(const c of [coordinates(-100,-100),coordinates(100,100),coordinates(-100,100),coordinates(100,-100)]) {
    const r=evaluate(c);assert.deepEqual(r.mask,{min:1,max:1});assert.equal(r.compositionAdmissible,true);
  }
});

test('seeded rectangles enclose simulated F32 side/corner/transition masks',()=>{
  for(let i=0;i<400;i++) {
    const x0=R(random()*64-16),y0=R(random()*60-16),x1=R(x0+random()*8),y1=R(y0+random()*8);
    const r=evaluate(coordinates(x0,y0,x1,y1));assert.equal(r.status,'bounded');assert.equal(r.gpuCertified,false);
    for(const x of [x0,R((x0+x1)/2),x1])for(const y of [y0,R((y0+y1)/2),y1])contains(r,simulate(x,y));
    assert.equal(r.compositionAdmissible,r.mask.min>=0&&r.mask.max<=1);
  }
});

test('zero-inclusive distance at support crossing is bounded through an upper sqrt, not treated as empty',()=>{
  const r=evaluate(coordinates(-1,14,1,14));
  assert.equal(r.status,'bounded');contains(r,0);contains(r,simulate(-1,14));assert.ok(r.mask.max>0);
  const tiny=evaluate(coordinates(-(2**-149),14));assert.equal(tiny.status,'bounded');contains(tiny,0);
});

test('moat transitions preserve polynomial overshoot and block composition admission',()=>{
  const r=evaluate(coordinates(-8,14,-4,14));
  assert.equal(r.status,'bounded');assert.ok(r.mask.max>1);assert.equal(r.compositionAdmissible,false);
  for(const x of [-8,-7,-6,-5,-4])contains(r,simulate(x,14));
  // One clamped axis alone need not certify length/moat >=1 after rounding.
  const side=evaluate(coordinates(-100,14));contains(side,1);assert.notDeepEqual(side.mask,{min:1,max:1});
});

test('unknown and unsupported arithmetic remain unknown without a mask or miss result',()=>{
  for(const c of [{status:'unknown',reason:'test'},coordinates(-1e40,0)]) {
    const r=evaluate(c);assert.equal(r.status,'unknown');assert.equal(r.mask,undefined);assert.equal(r.empty,undefined);assert.equal(r.gpuCertified,false);
  }
});

test('producer admission rejects malformed metadata and accepts moat independent of half-grid dimensions',()=>{
  const options={coordinates:coordinates(1,1),width:33,height:29,moatCells:8};
  for(const extra of [{width:2},{height:1026},{width:3.5},{moatCells:0},{moatCells:65},{moatCells:1.5},{moatCells:NaN},{moatCells:Infinity}])
    assert.throws(()=>bound({...options,...extra}),RangeError);
  for(const c of [null,{status:'empty'},{status:'bounded',x:{min:NaN,max:1},y:{min:0,max:1}},coordinates(2,0,1,1)])
    assert.throws(()=>bound({...options,coordinates:c}),RangeError);
  assert.equal(bound({...options,width:3,height:3,moatCells:64}).status,'bounded');
});

test('results are immutable snapshots and later calls do not leak internal mutable state',()=>{
  const c=coordinates(-2,14),r=evaluate(c),snapshot=JSON.stringify(r);
  assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.mask));
  assert.throws(()=>{r.mask.min=-100;},TypeError);
  c.x.min=-200;c.y.max=1000;evaluate(c);evaluate(coordinates(-100,-100));
  assert.equal(JSON.stringify(r),snapshot);
});
