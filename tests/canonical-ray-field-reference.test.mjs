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
test('changed-angle candidate needs tight polynomial bounds and preserves positive-hit controls',()=>{
 const a=archive('solar-finite-angle-tight-20261114','cpu.zip'),observed=archive('solar-history-observed-view-20261113'),rays=archive('canonical-ray-bounds-20261114');
 const exact=archive('solar-exact-frame-20261113'),reference=Buffer.from(exact['enabled-output.bin']);
 const report=JSON.parse(Buffer.from(a['result.json'])),untimed=({preparedMs,queryMs,...rest})=>rest;
 for(const [name,extra]of [['finite-angle-source-candidate',{}],['finite-angle-subdivided',{subdivisions:32}],['finite-angle-tight-polynomial',{tightSmoothstep:true}]]){
  const result=measureCanonicalRayFieldReference(observed['global-relief.bin'],rays['uniforms.bin'],rays['output.bin'],
   {supportCrossings:true,heightPolynomial:true,stablePointAngles:true,finiteParentLongitude:true,...extra});
  assert.deepEqual(untimed(result),untimed(report[name]));
  assert.match(result.scope,/changed-angle source candidate/);
  assert.equal(result.positive,extra.tightSmoothstep?125:0);
  for(const row of result.rows)if(reference.readFloatLE(row.index*64+20)>0)assert.equal(row.positive,false);
 }
});
