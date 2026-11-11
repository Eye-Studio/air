import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pointGpuBoundsFixture,checkPointGpuBounds} from './point-gpu-bounds-fixture.mjs';
import {pointGpuBoundsShader} from './point-gpu-bounds-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyPointGpuBounds(read,{originalContexts,canonicalSource,selectorSource,historicalActual}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,3);
  assert.equal(report.canonicalSha256,sha(canonicalSource));assert.equal(report.originalContextsSha256,sha(originalContexts));
  const fixture=pointGpuBoundsFixture(JSON.parse(originalContexts));assert.deepEqual(json('probe/contexts.json'),fixture.rows);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.equal(read('probe/shader.wgsl').toString(),pointGpuBoundsShader(canonicalSource,selectorSource,fixture.rows.length));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(report.prepareMs)&&report.prepareMs>=0);
  const actual=read('probe/actual.bin'),result=checkPointGpuBounds(fixture,actual);
  assert.equal(historicalActual.length,fixture.rows.length*5*16);
  for(let i=0;i<fixture.rows.length;i++)for(let k=0;k<5;k++)assert.ok(
    actual.subarray(i*96+16+k*16,i*96+32+k*16).equals(historicalActual.subarray((i*5+k)*16,(i*5+k+1)*16)),`Original scalar record${i}/${k} changed`);
  assert.deepEqual(report.result,result);return result;
}
