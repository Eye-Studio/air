import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pointGridGpuFixture,pointGridGpuShader,checkPointGridGpu} from './point-grid-gpu-probe.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyPointGridGpu(read,{field,originalContexts,canonicalSource,selectorSource,historicalActual}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,5);
  assert.equal(r.fieldSha256,sha(field));assert.equal(r.originalContextsSha256,sha(originalContexts));assert.equal(r.canonicalSha256,sha(canonicalSource));
  const fixture=pointGridGpuFixture(field,JSON.parse(originalContexts));assert.equal(r.packetSha256,sha(fixture.packet));
  assert.deepEqual(json('probe/contexts.json'),fixture.rows);assert.ok(read('probe/input.bin').equals(fixture.input));
  assert.equal(read('probe/shader.wgsl').toString(),pointGridGpuShader(canonicalSource,selectorSource,fixture.rows.length));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(r.prepareMs)&&r.prepareMs>=0);
  const result=checkPointGridGpu(fixture,read('probe/actual.bin'),historicalActual);assert.deepEqual(r.result,result);return result;
}
