import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {measureCanonicalRayFieldReference} from '../tools/canonical-ray-field-reference.mjs';
const archive=(name,file='gpu.zip')=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/'+file,import.meta.url)));
test('canonical source-model trial preserves zero admissions instead of promoting a box surrogate',()=>{
 const a=archive('canonical-ray-field-reference-20261114','cpu.zip'),observed=archive('solar-history-observed-view-20261113'),rays=archive('canonical-ray-bounds-20261114');
 const report=JSON.parse(Buffer.from(a['result.json']));
 const untimed=({preparedMs,queryMs,...rest})=>rest;
 for(const [name,options]of [['strict',{}],['crossing-polynomial',{supportCrossings:true,heightPolynomial:true}]]){
  const result=measureCanonicalRayFieldReference(observed['global-relief.bin'],rays['uniforms.bin'],rays['output.bin'],options);
  assert.deepEqual(untimed(result),untimed(report[name]));
  assert.equal(result.positive,0);assert.equal(result.unknown,175);assert.equal(result.gpuCertified,false);
 }
});
