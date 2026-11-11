import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {validateRocketUiLightingCapture,validateRocketCameraResidency} from '../tools/rocket-camera-residency-evidence.mjs';

const root=new URL('../docs/evidence/rocket-ui-lighting-20261111/',import.meta.url);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=JSON.parse(readFileSync(new URL('manifest-v2.json',root)));
const zipped=readFileSync(new URL('capture-v2.json.gz',root));
assert.equal(zipped.length,manifest.bytes);assert.equal(sha(zipped),manifest.sha256);
const archive=JSON.parse(gunzipSync(zipped,{maxOutputLength:128*1024*1024}));
assert.equal(archive.version,2);assert.deepEqual(archive.parent,manifest.parent);
assert.equal(archive.parent.archive,'../rocket-camera-residency-20261111/captures-v2.json.gz');
assert.equal(archive.parent.sha256,'7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c');
const parentBytes=readFileSync(new URL(archive.parent.archive,root));
assert.equal(parentBytes.length,archive.parent.bytes);assert.equal(sha(parentBytes),archive.parent.sha256);
const parent=JSON.parse(gunzipSync(parentBytes,{maxOutputLength:128*1024*1024}));
const cache=new Map();
function blob(ref){
  if(!cache.has(ref.sha256)){
    const record=archive.blobs[ref.sha256]??parent.blobs[ref.sha256];assert.ok(record);
    const bytes=Buffer.from(record.base64,'base64');assert.equal(bytes.length,record.bytes);
    assert.equal(sha(bytes),ref.sha256);cache.set(ref.sha256,bytes);
  }
  const bytes=cache.get(ref.sha256);assert.equal(bytes.length,ref.bytes);return bytes;
}
const file=path=>blob(archive.cases.uiLighting.files[path]);
const json=path=>JSON.parse(file(path));
function input(){
  const bytes=file('probe/global-relief.bin'),images={};
  for(const name of ['ground','horizon','sky']){
    images['view-'+name]=PNG.sync.read(file('probe/view-'+name+'.png')).data;
    assert.ok(images['view-'+name].equals(file('probe/view-'+name+'.rgba')));
  }
  return{fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),
    prepared:json('probe/prepared-status.json'),owner:json('owner.json'),
    packet:new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)),
    report:json('probe/view-sweep.json'),uiLightingProfile:json('probe/authored-ui-lighting.json'),images};
}

test('actual authored UI lighting capture retains complete source identities and full three-view GPU frames',()=>{
  const raw=input(),result=validateRocketUiLightingCapture(raw);
  assert.equal(result.authoredUiLightingSubset,true);assert.equal(result.candidate,false);
  assert.equal(result.admission,'initial-bank-unrequested');
  assert.deepEqual(result.views.states.map(s=>s.gpu.medianMs),[5.767168,11.403264,2.883584]);
  assert.equal(raw.owner.pid,16892);assert.equal(raw.owner.deadlineExpired,false);
  assert.equal(raw.settings.frame.autoExposure,true);assert.equal(raw.settings.frame.shadowMethod,3);
  assert.equal(raw.settings.frame.enableSmartReflections,1);
  for(const row of json('probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  for(const row of raw.uiLightingProfile.sources){
    const bytes=blob(archive.sources[row.sha256]);assert.ok(bytes.length>0);
  }
  const witness=json('probe/witness.json');assert.deepEqual(witness.errors,[]);assert.deepEqual(witness.diagnostics,[]);
  assert.equal(witness.changed,6358);
  const log=file('stdout.log').toString();
  assert.match(log,/ready directLighting \(98824 ms\)/);
  assert.match(log,/ready specularLighting \(107139 ms\)/);
  assert.match(log,/ready specularSolarLighting \(37669 ms\)/);
  assert.match(file('probe/source-tools__rocket-rhi-frame-gpu.mjs').toString(),/AIR_ROCKET_UI_LIGHTING/);
});

test('diagnostic cannot masquerade as old control or qualify with inconsistent settings and incomplete readiness',()=>{
  const pair=input();pair.settings.specularRetainedPair=true;
  assert.throws(()=>validateRocketUiLightingCapture(pair),/Retained pair requires separate/);
  const specular=input();specular.settings.specularLocalShadowQueries=true;specular.settings.diagnosticOnly=true;
  assert.throws(()=>validateRocketUiLightingCapture(specular),/Specular query diagnostic/);
  assert.throws(()=>validateRocketCameraResidency(input()),/not the ordinary control/);
  for(const mutate of [
    v=>{v.settings.nearGroundCamera=true;},
    v=>{v.settings.authoredUiLightingSubset=false;},
    v=>{v.settings.frame.shadowMethod=0;},
    v=>{v.settings.frame.autoExposure=false;},
    v=>{v.uiLightingProfile.settings.enableSmartReflections=0;},
    v=>{v.uiLightingProfile.sources[0].sha256='invalid';},
    v=>{v.prepared.reflection.base='compiling';},
    v=>{v.owner.deadlineExpired=true;},
  ]){const value=input();mutate(value);assert.throws(()=>validateRocketUiLightingCapture(value));}
});
