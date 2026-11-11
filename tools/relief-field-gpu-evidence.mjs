import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reliefFieldGpuFixture,reliefFieldGpuShader,checkReliefFieldGpu} from './relief-field-gpu-probe.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyReliefFieldGpu(read,{field,uniform,originalContexts,canonicalSource,selectorSource,historicalActual}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,6);
  assert.equal(r.fieldSha256,sha(field));assert.equal(r.uniformSha256,sha(uniform));assert.ok(read('probe/uniform.bin').equals(uniform));
  assert.equal(r.originalContextsSha256,sha(originalContexts));assert.equal(r.canonicalSha256,sha(canonicalSource));
  const fixture=reliefFieldGpuFixture(field,JSON.parse(originalContexts));assert.equal(r.packetSha256,sha(fixture.packet));
  assert.deepEqual(json('probe/contexts.json'),fixture.rows);assert.deepEqual(json('probe/bases.json'),fixture.bases);assert.ok(read('probe/input.bin').equals(fixture.input));
  assert.equal(read('probe/shader.wgsl').toString(),reliefFieldGpuShader(canonicalSource,selectorSource));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(r.prepareMs)&&r.prepareMs>=0);
  const result=checkReliefFieldGpu(fixture,read('probe/actual.bin'),historicalActual);assert.deepEqual(r.result,result);return result;
}
