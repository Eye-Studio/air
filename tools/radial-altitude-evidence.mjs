import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {radialAltitudeFixture,radialAltitudeShader,checkRadialAltitude} from './radial-altitude-probe.mjs';

export function verifyRadialAltitude(read,{uniforms,records,canonicalSource,selectorSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.adapter.vendor,'nvidia');assert.equal(report.resourcesDestroyed,12);
  assert.deepEqual(report.errors,[]);assert.equal(report.validationError,undefined);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(uniforms),report.uniformsSha256);assert.equal(sha(records),report.recordsSha256);
  const fixture=radialAltitudeFixture(uniforms,records);
  assert.deepEqual(json('probe/contexts.json'),fixture.contexts);assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));
  for(const[name,u]of Object.entries(fixture.cohorts))assert.ok(read('probe/uniforms-'+name+'.bin').equals(u));
  assert.equal(read('probe/shader.wgsl').toString(),radialAltitudeShader(canonicalSource,selectorSource));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  const result=checkRadialAltitude(fixture,read('probe/actual.bin'));assert.deepEqual(result,report.result);
  return {...result,scope:report.scope};
}
