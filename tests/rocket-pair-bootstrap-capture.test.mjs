import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateRocketPairBootstrapCapture,validateRocketUiLightingCapture} from '../tools/rocket-camera-residency-evidence.mjs';

const {archive,parents,blob}=loadRocketEvidence(new URL('../docs/evidence/rocket-pair-bootstrap-20261111/',import.meta.url),[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
  ['../rocket-source-migration-20261111/capture-v2.json.gz','f7b3fbb2f4ed1692c8292abe1e5a528147d292d5b1e6c11b939bcbdb1e2d6091'],
]);
const file=p=>blob(archive.cases.bootstrap.files[p]);
const json=p=>JSON.parse(file(p));
const packet=p=>{const b=file(p);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));};
function input(){
  const images={};for(const name of ['ground','horizon','sky']){
    images['view-'+name]=PNG.sync.read(file('probe/view-'+name+'.png')).data;
    assert.ok(images['view-'+name].equals(file('probe/view-'+name+'.rgba')));
  }
  return{fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),prepared:json('probe/prepared-status.json'),
    owner:json('owner.json'),packet:packet('probe/global-relief.bin'),actorPacket:packet('probe/actor-relief.bin'),
    actorPointFrame:json('probe/actor-point-frame.json'),bootstrapPointFrame:json('probe/bootstrap-point-frame.json'),
    report:json('probe/view-sweep.json'),uiLightingProfile:json('probe/authored-ui-lighting.json'),bootstrap:json('probe/pair-bootstrap.json'),images};
}
test('actual pair-capable progressive startup presents real actor v3 then commits v4 without another bank',()=>{
  const raw=input(),result=validateRocketPairBootstrapCapture(raw);
  assert.equal(raw.owner.pid,12144);assert.equal(raw.owner.code,0);assert.equal(raw.owner.deadlineExpired,false);
  assert.equal(result.firstVisibleMs,8963.801);assert.equal(result.firstCoreReadyMs,143228.12920000002);
  assert.equal(result.fullyReadyMs,294001.5125);assert.equal(raw.bootstrap.frames.length,8231);
  for(const name of ['ground','horizon','sky'])assert.ok(raw.images['view-'+name].equals(blob(parents[1].cases.uiLighting.files['probe/view-'+name+'.rgba'])));
  const preview=PNG.sync.read(file('probe/bootstrap-preview.png')).data;
  assert.ok(preview.equals(file('probe/bootstrap-preview.rgba')));assert.ok(!preview.equals(raw.images['view-horizon']));
  for(const row of json('probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  const witness=json('probe/witness.json');assert.deepEqual(witness.errors,[]);assert.deepEqual(witness.diagnostics,[]);
  const log=file('stdout.log').toString();
  for(const id of ['directLighting','specularLighting','specularSolarLighting'])assert.equal(log.split('ready '+id+' (').length-1,1,id);
  assert.match(log,/cache=\{"entries":15,"hits":0,"misses":15/);assert.match(log,/"pending":0/);
});
test('ordinary static capture cannot qualify bootstrap; missing preview, wrong word ABI, hidden bank changes reject',()=>{
  assert.throws(()=>validateRocketUiLightingCapture(input()),/own preview/);
  for(const mutate of [v=>{v.bootstrap.initial.core.state='ready';},v=>{v.actorPointFrame.length=64;},
    v=>{v.bootstrapPointFrame.length=32;},v=>{v.bootstrap.afterCommit.requested='single-point-v3';},
    v=>{v.bootstrap.frames[0].source.current='single-point-v3';},v=>{v.bootstrap.firstCoreReadyMs=0;},
    v=>{v.bootstrap.final.reflection.base='compiling';},v=>{v.bootstrap.frames[0].gpu=[];}]){
    const value=input();mutate(value);assert.throws(()=>validateRocketPairBootstrapCapture(value));
  }
});
