import test from 'node:test';
import assert from 'node:assert/strict';
import {rocketModelFromFlight} from '../engine/game/rocket-render-frame.mjs';
const orientation={right:{x:1,y:0,z:0},forward:{x:0,y:1,z:0},up:{x:0,y:0,z:-1}};
const zero={x:0,y:0,z:0};
function snapshot(){const s=new Float64Array(20);s[0]=1;s[8]=1;s[17]=Infinity;return s;}
test('f64 planetary/solar rebase retains submeter position before GPU conversion',()=>{
  const s=snapshot();s.set([1.5e11+.125,6371000.0625,-1.5e11-.25],1);
  const matrix=rocketModelFromFlight(s,orientation,{x:1.5e11,y:6371000,z:-1.5e11},zero);
  assert.deepEqual([...matrix.slice(12,15)],[.125,.0625,-.25]);
  assert.equal(matrix[0],1);assert.equal(matrix[5],1);assert.equal(matrix[10],1);
});
test('explicit model-space mass reference aligns the source pivot to physics position',()=>{
  const s=snapshot();s[2]=200;
  const m=rocketModelFromFlight(s,orientation,zero,{x:0,y:30,z:0});
  assert.equal(m[13],170);assert.equal(m[13]+m[5]*30,200);
  assert.equal(s[2],200);
});
test('orientation mismatch, mirrored basis, absent pivot and overflow cannot publish',()=>{
  const s=snapshot();s[7]=1;assert.throws(()=>rocketModelFromFlight(s,orientation,zero,zero),/disagree/);
  s[7]=0;assert.throws(()=>rocketModelFromFlight(s,{...orientation,up:{x:0,y:0,z:1}},zero,zero),/disagree/);
  assert.throws(()=>rocketModelFromFlight(s,orientation,zero));
  s[1]=1e300;assert.throws(()=>rocketModelFromFlight(s,orientation,zero,zero),/envelope/);
});
