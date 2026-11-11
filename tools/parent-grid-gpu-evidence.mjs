import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parentGridGpuFixture,parentGridGpuShader,checkParentGridGpu} from './parent-grid-gpu-probe.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyParentGridGpu(read,{field,originalContexts,canonicalSource,selectorSource,historicalActual,cohorts}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,10);
  assert.equal(r.fieldSha256,sha(field));assert.equal(r.originalContextsSha256,sha(originalContexts));assert.equal(r.canonicalSha256,sha(canonicalSource));
  for(const[name,u]of Object.entries(cohorts)){assert.equal(r.cohorts[name],sha(u));assert.ok(read('probe/uniforms-'+name+'.bin').equals(u));}
  const fixture=parentGridGpuFixture(field,JSON.parse(originalContexts));assert.equal(r.packetSha256,sha(fixture.packet));
  assert.deepEqual(json('probe/contexts.json'),fixture.rows);assert.ok(read('probe/input.bin').equals(fixture.input));
  assert.equal(read('probe/shader.wgsl').toString(),parentGridGpuShader(canonicalSource,selectorSource));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(r.prepareMs)&&r.prepareMs>=0);
  const result=checkParentGridGpu(fixture,read('probe/actual.bin'),historicalActual);assert.deepEqual(r.result,result);return result;
}
