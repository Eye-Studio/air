import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {heightEnvelopeQueryFixture,checkHeightEnvelopeQuery} from './height-envelope-query-fixture.mjs';
import {heightEnvelopeProbe} from './height-envelope-query-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export function verifyHeightEnvelopeQuery(read,{field}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,4);
  assert.equal(report.fieldSha256,sha(field));const fixture=heightEnvelopeQueryFixture(field);
  assert.equal(report.packetSha256,sha(fixture.packet));assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.equal(read('probe/shader.wgsl').toString(),heightEnvelopeProbe(fixture.cases.length));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(report.prepareMs)&&report.prepareMs>=0);
  const result=checkHeightEnvelopeQuery(fixture,read('probe/actual.bin'));assert.deepEqual(report.result,result);return result;
}
