import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseParentLongitudePolicy} from '../tools/parent-longitude-policy-diagnostics.mjs';
test('changed full-mixing source operation model bounds retained front intervals without opaque elision',()=>{
  const r=diagnoseParentLongitudePolicy();
  assert.equal(r.fronts,275);assert.equal(r.positive,273);assert.equal(r.negative,1);
  assert.equal(r.zeroIncluded,1);assert.equal(r.unknown,0);assert.deepEqual(r.reasons,{});
  assert.deepEqual(r.beforeParentPolicy,{positive:0,negative:1,zeroIncluded:1,unknown:273});
  assert.deepEqual(r.wholeRays,{clear:274,blocked:1,unknown:1,sourceClear:273,clippedSourceRays:273,
    queries:13363,maxQueries:53,positiveLeaves:6804,verificationQueries:6804,
    reasons:{blocked:1,'zero/contact interval':1}});
  assert.equal(r.fieldPolicy,'canonical-height-polynomial');
  assert.equal(r.parentLongitudePolicy,'finite-quotient-v1');
  assert.equal(r.pointAnglePolicy,'finite-linear-near-zero');
  assert.equal(r.sourceArchive,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.equal(r.rayArchive,'52255531bf70fb6dee4f29e82604639266e8c22e2512678ea35735f2615e4463');
});
