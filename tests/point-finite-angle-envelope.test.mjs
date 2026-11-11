import test from 'node:test';
import assert from 'node:assert/strict';
import {boundFinitePointAngle as angle} from '../engine/world/point-finite-angle-envelope.mjs';
import * as f from '../engine/world/f32-coordinate-interval.mjs';

const P=x=>f.interval(x,x),L=2**-12;
const actual=(y,x)=>Math.fround(x>=1&&Math.abs(y)<=Math.fround(x*L)?Math.fround(y/x):Math.atan2(y,x));
test('explicit quotient graph admits zero/subnormal numerators without certifying raw atan2 there',()=>{
  for(const x of [1,2,6371000])for(const y of [-(2**-127),-0,0,2**-127]){
    const b=angle(P(y),P(x)),v=actual(y,x);assert.ok(v>=b.min&&v<=b.max);assert.ok(b.min<=0&&b.max>=0);
  }
  assert.throws(()=>f.atan2PositiveX(P(0),P(6371000)));
});
test('mixed linear/atan branches enclose endpoints, transition points and signed samples',()=>{
  for(const [lo,hi]of [[-L*2,L*2],[-L*2,-L/2],[L/2,L*2],[-.1,.1]]){
    const b=angle(f.interval(lo,hi),f.interval(1,2));
    for(const x of [1,1.25,2])for(const y of [lo,hi,0,-x*L,x*L]){
      if(y<lo||y>hi)continue;const v=actual(Math.fround(y),Math.fround(x));assert.ok(v>=b.min&&v<=b.max);
    }
  }
  assert.throws(()=>angle(P(0),f.interval(.5,2)),/straddles/);
});
test('guarded real-angle approximation has bounded cubic error and preserves ordinary atan fallback',()=>{
  for(let i=-64;i<=64;i++){
    const z=L*i/64;assert.ok(Math.abs(z-Math.atan(z))<=Math.abs(z)**3/3+Number.EPSILON);
  }
  assert.deepEqual(angle(P(.1),P(1)),f.atan2PositiveX(P(.1),P(1)));
});
