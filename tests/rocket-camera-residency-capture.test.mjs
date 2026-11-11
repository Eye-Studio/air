import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {validateRocketCameraResidency,validateRocketCameraQueryCandidate} from '../tools/rocket-camera-residency-evidence.mjs';

const root = new URL('../docs/evidence/rocket-camera-residency-20261111/',import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest-v2.json',root)));
const zipped = readFileSync(new URL('captures-v2.json.gz',root));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(zipped.length,manifest.bytes); assert.equal(sha(zipped),manifest.sha256);
const archive = JSON.parse(gunzipSync(zipped,{maxOutputLength:128*1024*1024}));
assert.equal(archive.version,2);
const buffers = new Map();
function blob(reference) {
  if (!buffers.has(reference.sha256)) {
    const item = archive.blobs[reference.sha256], bytes = Buffer.from(item.base64,'base64');
    assert.equal(bytes.length,item.bytes); assert.equal(sha(bytes),reference.sha256);
    buffers.set(reference.sha256,bytes);
  }
  const bytes = buffers.get(reference.sha256); assert.equal(bytes.length,reference.bytes); return bytes;
}
function file(name,path) { return blob(archive.cases[name].files[path]); }
function json(name,path) { return JSON.parse(file(name,path)); }
function input(name) {
  const bytes = file(name,'probe/global-relief.bin'),images = {};
  for (const label of ['view-ground','view-horizon','view-sky','rigid-on','rigid-off']) {
    images[label] = PNG.sync.read(file(name,'probe/'+label+'.png')).data;
    assert.ok(images[label].equals(file(name,'probe/'+label+'.rgba')),'Lossless readback preservation');
  }
  return {fixture:json(name,'probe/fixture.json'),settings:json(name,'probe/input-settings.json'),
    prepared:json(name,'probe/prepared-status.json'),owner:json(name,'owner.json'),
    packet:new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)),
    report:json(name,'probe/view-sweep.json'),images};
}

test('retained full-RHI camera run has actual two source windows and explicit initial-bank admission',()=>{
  const wrongProfile=input('baseline');wrongProfile.settings.authoredUiLightingSubset=true;
  assert.throws(()=>validateRocketCameraResidency(wrongProfile),/not the ordinary control/);
  const value = validateRocketCameraResidency(input('baseline'));
  assert.equal(value.actorKey,'terrain/16/2880/1072'); assert.equal(value.cameraKey,'terrain/16/2879/1072');
  assert.equal(value.admission,'initial-bank-unrequested');
  assert.equal(value.shape.pointCount,2);
  assert.equal(value.views.states[1].gpu.medianMs,11.075584);
  for (const source of Object.values(archive.sources)) blob(source);
  for (const name of ['baseline','candidate']) {
    const provenance = json(name,'probe/source-provenance.json');
    for (const row of provenance.files) assert.ok(archive.sources[row.sha256],'Executed source snapshot');
  }
  const failed = json('tls-failure','owner.json');
  assert.equal(failed.passed,false); assert.equal(failed.code,1);
  assert.match(file('tls-failure','stderr.log').toString(),/Requested real point service/);
});

test('dual-point query candidate preserves all inputs and images but still fails the five-percent ground median gate',()=>{
  const a = input('baseline'),b = input('candidate');
  const reference = validateRocketCameraResidency(a),candidate = validateRocketCameraQueryCandidate(b);
  assert.deepEqual(b.settings.frame,a.settings.frame); assert.deepEqual(b.settings.view,a.settings.view);
  assert.deepEqual(b.settings.mission,a.settings.mission);
  assert.deepEqual(b.packet,a.packet);
  assert.deepEqual(json('candidate','probe/mesh-input.json'),json('baseline','probe/mesh-input.json'));
  for (const key of Object.keys(a.images)) assert.ok(b.images[key].equals(a.images[key]),key);
  const ratios = candidate.views.states.map((state,index)=>({name:state.name,
    median:state.gpu.medianMs/reference.views.states[index].gpu.medianMs,
    p95:state.gpu.p95Ms/reference.views.states[index].gpu.p95Ms}));
  assert.ok(ratios[0].median>1.05,'Keep the failed nonregression gate visible');
  assert.equal(ratios.every(row=>row.median<=1.05&&row.p95<=1.05),false);
  assert.throws(()=>validateRocketCameraResidency(b),/Explicit query variant/);
});

test('field, source-bank, pending compilation and failed-owner controls cannot qualify camera timing',()=>{
  for (const mutate of [
    value=>{value.prepared.core.state='compiling';},
    value=>{value.prepared.reliefSource.current='single-point-v3';},
    value=>{value.prepared.reliefSource.state='compiling';},
    value=>{value.prepared.reliefSource.requested='point-pair-v3-v4';},
    value=>{value.prepared.reliefSource.error='compile failed';},
    value=>{value.prepared.reflection.base='compiling';},
    value=>{value.fixture.cameraResidency.status.cameraPointActive=false;},
    value=>{value.owner.deadlineExpired=true;},
    value=>{value.packet[value.packet[value.packet[15]+37]+40]+=1;},
  ]) {
    const value=input('baseline'); mutate(value); assert.throws(()=>validateRocketCameraResidency(value));
  }
});
