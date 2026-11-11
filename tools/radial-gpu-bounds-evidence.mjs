import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {radialGpuBoundsFixture,radialGpuBoundsShader,checkRadialGpuBounds} from './radial-gpu-bounds-probe.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyRadialGpuBounds(read,{originalContexts,canonicalSource,selectorSource,historicalActual,cohorts}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,12);
  assert.equal(r.canonicalSha256,sha(canonicalSource));assert.equal(r.originalContextsSha256,sha(originalContexts));
  for(const[name,u]of Object.entries(cohorts)){assert.equal(r.cohorts[name],sha(u));assert.ok(read('probe/uniforms-'+name+'.bin').equals(u));}
  const fixture=radialGpuBoundsFixture(JSON.parse(originalContexts));assert.deepEqual(json('probe/contexts.json'),fixture.rows);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.equal(read('probe/shader.wgsl').toString(),radialGpuBoundsShader(canonicalSource,selectorSource));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(r.prepareMs)&&r.prepareMs>=0);
  const result=checkRadialGpuBounds(fixture,read('probe/actual.bin'),historicalActual);assert.deepEqual(r.result,result);return result;
}
