import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reliefFieldGpuShader} from './relief-field-gpu-probe.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyReliefBoundsOnly(read,{canonicalSource,selectorSource,referenceInput,referenceActual}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),r=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.resourcesDestroyed,6);
  assert.equal(r.referenceSha256,sha(referenceActual));assert.ok(read('probe/input.bin').equals(referenceInput));
  assert.equal(read('probe/shader.wgsl').toString(),reliefFieldGpuShader(canonicalSource,selectorSource,{boundsOnly:true}));
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));assert.ok(Number.isFinite(r.prepareMs)&&r.prepareMs>=0);
  assert.equal(referenceActual.length%240,0);const count=referenceActual.length/240,actual=read('probe/actual.bin');assert.equal(actual.length,count*80);
  for(let i=0;i<count;i++)assert.ok(actual.subarray(i*80,(i+1)*80).equals(referenceActual.subarray(i*240,i*240+80)),`Bounds-only context${i} changed`);
  assert.equal(r.exactContexts,count);return{exactContexts:count,resourcesDestroyed:6,prepareMs:r.prepareMs};
}
