import test from 'node:test';
import assert from 'node:assert/strict';
import {boundSmoothstepPolynomial as bound} from '../engine/world/smoothstep-polynomial-envelope.mjs';
test('correlated polynomial enclosure stays tight without clipping output overshoot',()=>{
 const b=bound({min:0,max:1});assert.ok(b.min<0&&b.min>-.0001);assert.ok(b.max>1&&b.max<1.0001);
 for(let i=0;i<=100000;i++){
  const t=Math.fround(i/100000),r=Math.fround;
  for(const value of [r(r(t*t)*r(3-r(2*t))),r(3*r(t*t)-2*r(r(t*t)*t)),t*t*(3-2*t)])
   assert.ok(value>=b.min&&value<=b.max);
 }
});
test('narrow monotone intervals enclose rounded interior constructions',()=>{
 const r=Math.fround;
 for(let i=0;i<1000;i++){
  const low=r(i/1000),high=r((i+1)/1000),b=bound({min:low,max:high});
  for(let j=0;j<=8;j++){
   const t=r(low+(high-low)*j/8),value=r(r(t*t)*r(3-r(2*t)));
   assert.ok(value>=b.min&&value<=b.max);
  }
 }
 for(const t of [{min:-.1,max:1},{min:0,max:2},{min:NaN,max:1},{min:1,max:0}])assert.throws(()=>bound(t),RangeError);
});
