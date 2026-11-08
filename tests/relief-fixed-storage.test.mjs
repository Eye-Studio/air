// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { buildFixedReliefStage,RELIEF_FIXED_WORDS,RELIEF_FIXED_BYTES,RELIEF_FIXED_POLICY } from '../tools/relief-fixed-storage.mjs';

const host = await loadRayTransport('specular');
const code = host.manifest.buildSpecularTransportWGSL(host.ray,CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
const input = {code,bindGroups:[{entries:[{binding:18,visibility:4,buffer:{type:'read-only-storage'}}]}]};
test('entry-v0 historical: capacity covers maximum supported single-v3 schema, not v4 or per-eye allocations',()=>{
  assert.equal(RELIEF_FIXED_WORDS,10744285); assert.equal(RELIEF_FIXED_BYTES,42977140);
  assert.equal(RELIEF_FIXED_POLICY.logicalPacketAuthority,false);
  for(const key of ['qualityAccepted','performanceAccepted','ordinaryAccepted','portableWgslCertificate']) assert.equal(RELIEF_FIXED_POLICY[key],false);
});
test('entry-v0 historical: layout control changes no WGSL; fixed storage changes only type and length expressions',()=>{
  assert.deepEqual(buildFixedReliefStage(input,'original'),input);
  const layout=buildFixedReliefStage(input,'layout'),fixed=buildFixedReliefStage(input,'fixed');
  assert.equal(layout.code,code); assert.deepEqual(layout.bindGroups,fixed.bindGroups);
  assert.equal(fixed.bindGroups[0].entries[0].buffer.minBindingSize,RELIEF_FIXED_BYTES);
  assert.equal(fixed.code.replace('array<f32, 10744285>','array<f32>').replaceAll('10744285u','arrayLength(&globalRelief)'),code);
  assert.equal(input.bindGroups[0].entries[0].buffer.minBindingSize,undefined);
});
test('entry-v0 historical: unknown sources, modes and existing layout contracts fail closed',()=>{
  assert.throws(()=>buildFixedReliefStage(input,'auto'));
  assert.throws(()=>buildFixedReliefStage({...input,code:code+' '},'fixed'));
  const changed=structuredClone(input);changed.bindGroups[0].entries[0].buffer.minBindingSize=64;
  assert.throws(()=>buildFixedReliefStage(changed,'fixed'));
});
const validator=process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url)),
    fileURLToPath(new URL('../native/target/debug/wgsl-validate',import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: Naga accepts fixed-capacity current Solar',{skip:!validator||!existsSync(validator)},()=>{
  const result=spawnSync(validator,[],{input:buildFixedReliefStage(input,'fixed').code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
});
