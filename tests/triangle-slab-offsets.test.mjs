import test from 'node:test';
import assert from 'node:assert/strict';
import {triangleSlabOffsetsSource} from '../engine/water/triangle-slab-offsets.mjs';
import {offsetsCases,offsetsFastDomain} from './triangle-slab-offsets-fixture.mjs';
test('paired subtraction retains scalar identity priority and both original interval adds',()=>{
  const s=triangleSlabOffsetsSource;
  assert.match(s,/occupiedClipNormalOrZeroBits\(bitcast<u32>\(lo\)\)/);
  assert.match(s,/occupiedClipNormalOrZeroBits\(bitcast<u32>\(hi\)\)/);
  assert.match(s,/if\(!occupiedIntervalAdmitted\(o\)\)/);
  assert.match(s,/select\(select\(select\(sum,vec4f\(0.0\),cancel\),left,rightZero\),right,leftZero\)/);
  assert.match(s,/OccupiedClipInterval\(lower.x,upper.y,1u\),OccupiedClipInterval\(lower.z,upper.w,1u\)/);
  assert.match(s,/occupiedIntervalAdd\(occupiedIntervalExact\(lo\),negative\),occupiedIntervalAdd\(occupiedIntervalExact\(hi\),negative\)/);
  assert.match(s,/return triangleSlabOffsetsReference\(lo,hi,o\)/);
});
test('offset corpus includes gated, boundary, invalid, signed-zero and cancellation cases',()=>{
  const c=offsetsCases();assert.ok(c.filter(x=>x.fast).length>8000);assert.ok(c.filter(x=>!x.fast).length>100);
  assert.equal(offsetsFastDomain(0,-0,[-0,0,1]),true);
  assert.equal(offsetsFastDomain(1,2,[2,1,1]),false);
  assert.equal(offsetsFastDomain(1,2,[0,1,0]),false);
});
