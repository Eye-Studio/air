import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {occupiedMultiplyFastSource} from '../engine/water/occupied-multiply-fast-source.mjs';
import {multiplyFastCases,multiplyFastDomain,productEnclosure} from './occupied-multiply-fast-fixture.mjs';

test('canonical scalar arithmetic and fallback remain the exact checkpoint source',()=>{
  const source=readFileSync(new URL('../engine/water/occupied-interval-source.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  const original=source.replace("import {occupiedMultiplyFastSource} from './occupied-multiply-fast-source.mjs';\n\n",'')
    .replace('return occupiedIntervalMultiplyFast(a,b);','return occupiedIntervalEndpointHull(a,b,false);')
    .replace('`+occupiedMultiplyFastSource;','`;');
  assert.notEqual(original,source);
  assert.equal(createHash('sha256').update(original).digest('hex'),'342fe8ff3c56492fc824badf2f9ac5926fd0ac885cf654357719875972c8f80e');
});

test('four products retain all corners, zero/unit identities and full fallback',()=>{
  const s=occupiedMultiplyFastSource;
  assert.match(s,/occupiedIntervalAdmitted\(a\)&&occupiedIntervalAdmitted\(b\)/);
  assert.match(s,/magnitude<=vec4f\(1e12\)/);assert.match(s,/magnitude>=vec4f\(1e-12\)/);
  assert.match(s,/left.x\*right.x,left.y\*right.y,left.z\*right.z,left.w\*right.w/);
  assert.match(s,/let exact=zero\|\(abs\(left\)==vec4f\(1.0\)\)\|\(abs\(right\)==vec4f\(1.0\)\)/);
  assert.match(s,/select\(product,vec4f\(0.0\),zero\)/);
  assert.match(s,/min\(min\(lower.x,lower.y\),min\(lower.z,lower.w\)\)/);
  assert.match(s,/max\(max\(upper.x,upper.y\),max\(upper.z,upper.w\)\)/);
  assert.match(s,/return occupiedIntervalEndpointHull\(a,b,false\)/);
});

test('independent corpus covers both invalid operands and extreme product ownership',()=>{
  const cases=multiplyFastCases();
  assert.ok(cases.filter(c=>c.fast).length>8000);
  assert.ok(cases.filter(c=>!c.fast).length>1000);
  for(const key of ['a','b']){
    assert.ok(cases.some(c=>c[key][2]===0));
    assert.ok(cases.some(c=>c[key][0]>c[key][1]));
  }
  assert.equal(multiplyFastDomain([0,-0,1],[-2,4,1]),true);
  assert.deepEqual(productEnclosure([-2,3,1],[-4,5,1]),{lo:-12,hi:15});
});
