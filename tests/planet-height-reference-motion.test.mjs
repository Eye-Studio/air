import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlanetHeightReferenceMotion as create} from '../engine/world/planet-height-reference-motion.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
function packet(){
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const bytes=e.blob(e.archive.cases.attribution.files['probe/global-relief.bin']);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
}
test('owned captured v4 packet survives caller mutation and reports component refusals',()=>{
  const input=packet(),model=create(input);
  const args={cameraPosition:[0,0,6371100],bodyCenter:[0,0,0],bodyRadius:6371000,
    cameraHeight:100,origin:[100,200,6371100],direction:[1,.5,-1],t0:1,t1:2};
  const before=model.bound(args);input.fill(NaN);
  assert.deepEqual(model.bound(args),before);
  assert.equal(before.cpuSnapshotOwned,true);assert.equal(before.gpuUploadAuthenticated,false);
  assert.equal(before.runtimeAdmitted,false);
  assert.deepEqual(Object.keys(before.components),['parent','actor','camera','mask']);
});
test('unsupported or shared packets cannot produce an owned reference model',()=>{
  assert.throws(()=>create(new Float32Array(new SharedArrayBuffer(64))),RangeError);
  const input=packet();input[0]=2;assert.throws(()=>create(input),RangeError);
});
