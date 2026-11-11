import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyAtmosphereQueryAttribution,verifyAtmosphereQueryReplay} from '../tools/atmosphere-query-attribution-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const readCase=k=>n=>{const ref=e.archive.cases[k].files[n];assert.ok(ref,k+':'+n);return e.blob(ref);};
const capture=readCase('attribution'),replay=readCase('replay'),selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
test('actual273 rays hit iteration limit with forward progress and retain exact HDR',()=>{
  assert.equal(e.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  const r=verifyAtmosphereQueryAttribution(capture,selector);assert.deepEqual(r,e.manifest.result);
  assert.deepEqual(r.sampled,{count:273,returnCounts:{iterationLimit:273},iterations:279552,retries:0,stagnations:0,backwards:0});
});
test('standalone RTX replay retains all128B records, actualUBO and field packet, not just misses',()=>{
  assert.deepEqual(verifyAtmosphereQueryReplay(capture,replay,selector),e.manifest.replayResult);
  for(const n of ['probe/actual-records.bin','probe/uniforms.bin','probe/field.bin']){
    const changed=Buffer.from(replay(n));changed[0]^=1;
    assert.throws(()=>verifyAtmosphereQueryReplay(capture,p=>p===n?changed:replay(p),selector));
  }
});
test('record poison and pixel/ordinal identity cannot be replaced by forged success',()=>{
  const n='probe/query-samples-sun-0-horizon.bin',changed=Buffer.from(capture(n));let slot=0;
  while(changed.readUInt32LE(slot*128+124)===0x41515259)slot++;
  changed[slot*128]^=1;
  assert.throws(()=>verifyAtmosphereQueryAttribution(p=>p===n?changed:capture(p),selector));
});
test('failed NaN, default-limit and reserved-word attempts remain failed beside actual pipeline preflight',()=>{
  for(const name of ['nan-failed','preflight-limit-failed','replay-keyword-failed']){
    const read=readCase(name),owner=JSON.parse(read('owner.json'));assert.equal(owner.code,1);assert.equal(owner.passed,false);assert.equal(owner.deadlineExpired,false);
  }
  assert.match(readCase('nan-failed')('probe/atmosphere-query-counter-diagnostics.json').toString(),/nan cannot be represented/);
  assert.match(readCase('preflight-limit-failed')('stderr.log').toString(),/storage textures.*maximum per-stage limit/s);
  assert.match(readCase('replay-keyword-failed')('probe/diagnostics.json').toString(),/reserved keyword/);
  const read=readCase('preflight-fixed');assert.equal(JSON.parse(read('owner.json')).code,0);
  const report=JSON.parse(read('probe/report.json'));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.match(report.scope,/no dispatch/);
});
