import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateRocketSunElevationCapture} from '../tools/rocket-sun-elevation-evidence.mjs';
const root=new URL('../docs/evidence/rocket-near-ground-sun-20261111/',import.meta.url);
const {manifest,archive,blob}=loadRocketEvidence(root,[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
assert.equal(manifest.sha256,'fe4ce2648c9cc7e4744b7d23155e4a5f70967e45c6d78c2827efc986024f043b');
const file=(name,p)=>blob(archive.cases[name].files[p]),json=(name,p)=>JSON.parse(file(name,p));
function input(){
  const name='canonical',report=json(name,'probe/sun-sweep.json'),baseline=json(name,'probe/view-sweep.json'),images={};
  for(const s of [...baseline.states,...report.states])images[s.image.name]=file(name,'probe/'+s.image.name+'.rgba');
  return {owner:json(name,'owner.json'),fixture:json(name,'probe/fixture.json'),settings:json(name,'probe/input-settings.json'),
    prepared:json(name,'probe/prepared-status.json'),baseline,report,images};
}
test('actual horizon Sun reproduces a 330ms GPU frame with terrain and completed real RHI',()=>{
  const v=input(),result=validateRocketSunElevationCapture(v);
  assert.equal(v.owner.pid,26892);assert.equal(v.owner.code,0);
  const ground=result.states.find(s=>s.elevation===0&&s.name==='ground');
  assert.equal(ground.gpu.medianMs,330.039296);
  assert.equal(ground.passes['pro-atmosphere'].medianMs,326.959104);
  assert.equal(file('canonical','probe/global-relief.bin').readFloatLE(0),4);
  for(const row of json('canonical','probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  assert.deepEqual(json('canonical','probe/final-progress.json').errors,[]);
});
test('partial failed progress writer stays failed; solar pose, sample, image and readiness mutations reject',()=>{
  const failed=json('failed-progress','owner.json');assert.equal(failed.code,1);assert.equal(failed.passed,false);
  assert.match(file('failed-progress','stderr.log').toString(),/EEXIST/);
  assert.equal(json('failed-progress','probe/sun-sweep-progress.json').states.length,1);
  for(const mutate of [
    v=>{v.owner=failed;},v=>{v.settings.sunElevationSweep=false;},v=>{v.settings.frame.sunDir={x:0,y:0,z:0};},
    v=>{v.prepared.core.state='pending';},v=>{v.report.states.pop();},v=>{v.report.states[0].sunDir.x+=.01;},
    v=>{v.report.states[0].gpu.pop();},v=>{v.report.states[0].counters[0].textures=1;},
    v=>{v.report.states[0].image.sha256='0'.repeat(64);},
  ]){const v=input();mutate(v);assert.throws(()=>validateRocketSunElevationCapture(v));}
});
