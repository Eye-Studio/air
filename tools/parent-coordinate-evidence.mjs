import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parentCoordinateFixture,parentCoordinateShader,checkParentCoordinate} from './parent-coordinate-probe.mjs';

export function verifyParentCoordinate(read,{uniforms,records,field,canonicalSource,selectorSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.adapter.vendor,'nvidia');assert.equal(report.resourcesDestroyed,9);
  assert.deepEqual(report.errors,[]);assert.equal(report.validationError,undefined);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  for(const[name,value]of Object.entries({uniforms,records,field}))assert.equal(sha(value),report[name+'Sha256']);
  const fixture=parentCoordinateFixture(uniforms,records,field);
  for(const name of ['northeast','northwest','southeast'])
    assert.equal(fixture.contexts.find(c=>c.name===name).bound.status,'bounded');
  assert.deepEqual(json('probe/contexts.json'),fixture.contexts);assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.ok(read('probe/header.bin').equals(fixture.header));
  for(const[name,u]of Object.entries(fixture.cohorts))assert.ok(read('probe/uniforms-'+name+'.bin').equals(u));
  assert.equal(read('probe/shader.wgsl').toString(),parentCoordinateShader(canonicalSource,selectorSource));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const result=checkParentCoordinate(fixture,read('probe/actual.bin'));assert.deepEqual(result,report.result);
  return {...result,scope:report.scope};
}
