import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {triangleLaunchIntervalSource} from '../engine/water/triangle-launch-interval.mjs';
import {triangleSlabDivisionSource} from '../engine/water/triangle-slab-division.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {slabDivisionCases,slabFastDomain} from './triangle-slab-fixture.mjs';

test('box retains the original traversal with only paired-offset and division call replacements',()=>{
  const box=extractUniqueFunction(triangleLaunchIntervalSource,'triangleIBox');
  const restored=box.replace(`    let offsets=triangleSlabOffsets(lo[axis],hi[axis],o);
    var near=offsets.near;var far=offsets.far;`,`    var near=triangleISub(occupiedIntervalExact(lo[axis]),o);
    var far=triangleISub(occupiedIntervalExact(hi[axis]),o);`).replace(`    let range=triangleSlabDivide(near,far,abs(d));
    if(range.valid==0u){return true;}
    enter=max(enter,range.lo);exit=min(exit,range.hi);`,`    let lower=occupiedIntervalDividePositive(near,occupiedIntervalExact(abs(d)));
    let upper=occupiedIntervalDividePositive(far,occupiedIntervalExact(abs(d)));
    if(!occupiedIntervalAdmitted(lower)||!occupiedIntervalAdmitted(upper)){return true;}
    enter=max(enter,lower.lo);exit=min(exit,upper.hi);`);
  assert.notEqual(restored,box);
  assert.equal(createHash('sha256').update(restored).digest('hex'),'4fd0c932964776e4e236c1f5c8d22d1f90ae466d0d6795ace381f6f120b77a2f');
});

test('fast path retains all four extrema, exact zero/unit identities and canonical fallback',()=>{
  const code=triangleSlabDivisionSource;
  assert.match(code,/denom>=1e-8&&denom<=1.0/);assert.match(code,/magnitude<=vec4f\(1e12\)/);
  assert.match(code,/magnitude>=vec4f\(1e-20\)/);assert.match(code,/if\(denom==1.0\)/);
  assert.match(code,/vec4f\(n.x\/denom,n.y\/denom,n.z\/denom,n.w\/denom\)/);
  assert.match(code,/min\(lower.x,lower.y\),max\(upper.z,upper.w\)/);
  assert.match(code,/select\(raw,vec4u\(0x3f800000u\),zero\)/);
  assert.match(code,/return triangleSlabDivideReference\(near,far,denom\)/);
  assert.match(code,/if\(!occupiedIntervalAdmitted\(lower\)\|\|!occupiedIntervalAdmitted\(upper\)\)/);
});

test('oracle corpus covers fast, fallback and invalid interval inputs',()=>{
  const cases=slabDivisionCases();assert.ok(cases.filter(c=>c.fast).length>8000);
  assert.ok(cases.filter(c=>!c.fast).length>100);
  assert.equal(slabFastDomain([0,-0,1],[-2,4,1],1),true);
  assert.equal(slabFastDomain([2,1,1],[-2,4,1],1),false);
  assert.equal(slabFastDomain([0,1,0],[-2,4,1],1),false);
  assert.ok(cases.some(c=>c.far[0]>c.far[1]));
  assert.ok(cases.some(c=>c.far[2]===0));
  assert.ok(cases.some(c=>c.denom<1&&c.denom>.999999));
  assert.ok(cases.some(c=>c.denom>1&&c.denom<1.000001));
  assert.equal(slabFastDomain([-2,4,1],[2,1,1],1),false);
  assert.equal(slabFastDomain([-2,4,1],[0,1,0],1),false);
});
