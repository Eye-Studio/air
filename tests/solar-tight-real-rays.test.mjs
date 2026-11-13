import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {diagnoseParentLongitudePolicy} from '../tools/parent-longitude-policy-diagnostics.mjs';
test('tight weights preserve complete positive partitions on recorded atmosphere rays',()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/solar-tight-real-rays-20261114/cpu.zip',import.meta.url)));
 for(const [name,encloseShell,queries,leaves]of [['clipped',false,5907,3077],['shell',true,5905,3076]]){
  const expected=JSON.parse(Buffer.from(a[name+'.json'])).result;
  const result=diagnoseParentLongitudePolicy({tightSmoothstep:true,encloseShell});assert.deepEqual(result,expected);
  assert.equal(result.wholeRays.sourceClear,273);assert.equal(result.wholeRays.blocked,1);assert.equal(result.wholeRays.unknown,1);
  assert.equal(result.wholeRays.queries,queries);assert.equal(result.wholeRays.positiveLeaves,leaves);
  assert.equal(result.wholeRays.verificationQueries,leaves);
  if(encloseShell)assert.deepEqual(result.shellEnclosure,{bounded:273,unknown:0,reasons:{}});
 }
 assert.throws(()=>diagnoseParentLongitudePolicy({encloseShell:1}),TypeError);
});
