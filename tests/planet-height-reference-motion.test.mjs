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
test('owned exact-zero mask may elide reference camera correction while preserving raw refusal',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
  const input=JSON.parse(e.blob(e.archive.cases.classifier.files['probe/inputs.json']))[0];
  const options={referenceParentCoordinates:true,referencePointCoordinates:true};
  const plain=create(packet(),options),elided=create(packet(),{...options,zeroMaskCameraElision:true});
  const args={...input,t0:5764.36346486189,t1:5764.494466940542};
  assert.equal(plain.boundField(args).status,'unknown');
  const r=elided.boundField(args);assert.equal(r.status,'bounded');
  assert.equal(r.heightMotion.referenceCameraPolicy,'exact-real-zero-mask');
  assert.equal(r.heightMotion.components.camera.status,'unknown');
  assert.deepEqual(r.heightMotion.components.mask.referenceMask,{min:0,max:0});
  assert.ok(r.referenceFieldValue.min>0);assert.equal(r.runtimeAdmitted,false);
  assert.equal(r.gpuUploadAuthenticated,false);
});
test('weighted support reference preserves actor raw refusal while bounding continuous correction',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
  const input=JSON.parse(e.blob(e.archive.cases.classifier.files['probe/inputs.json']))[0];
  const options={referenceParentCoordinates:true,referencePointCoordinates:true,zeroMaskCameraElision:true};
  const plain=create(packet(),options),weighted=create(packet(),{...options,weightedSupportReference:true});
  const args={...input,t0:6707.57843115904,t1:6707.709433237692};
  assert.equal(plain.boundField(args).status,'unknown');
  const r=weighted.boundField(args);assert.equal(r.status,'bounded');
  assert.equal(r.heightMotion.referenceCompositionPolicy,'weighted-support-correction');
  assert.equal(r.heightMotion.components.actor.status,'unknown');
  assert.equal(r.heightMotion.corrections.actor.status,'bounded');
  assert.ok(r.referenceFieldValue.min>0);assert.equal(r.runtimeAdmitted,false);
  assert.throws(()=>create(packet(),{weightedSupportReference:true}),RangeError);
});
