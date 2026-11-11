import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateNearGroundCamera} from '../tools/rocket-near-ground-evidence.mjs';
import {validateRocketViewSweep} from '../tools/rocket-rhi-view-evidence.mjs';

test('actual near-ground RHI capture retains physical clearance, v4 fields and complete measured images',()=>{
  const root=new URL('../docs/evidence/rocket-near-ground-20261111/',import.meta.url);
  const {manifest,archive,blob}=loadRocketEvidence(root,[
    ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
    ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
  ]);
  assert.equal(manifest.sha256,'f23aea5f8de6aa246419d0d14b7d24de27ca87a6ebd5cf36ba1ee0d9edfa842c');
  const files=archive.cases['near-ground'].files,file=p=>blob(files[p]),json=p=>JSON.parse(file(p));
  const owner=json('owner.json');assert.equal(owner.pid,5976);assert.equal(owner.code,0);
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  const fixture=json('probe/fixture.json'),settings=json('probe/input-settings.json');
  assert.equal(validateNearGroundCamera(fixture,settings).clearance,1.7);
  assert.equal(file('probe/global-relief.bin').readFloatLE(0),4);
  const prepared=json('probe/prepared-status.json');assert.equal(prepared.core.state,'ready');
  assert.equal(prepared.reflection.base,'ready');assert.equal(prepared.reliefSource.current,'point-pair-v3-v4');
  const report=json('probe/view-sweep.json'),images={};
  for(const s of report.states){
    const name=s.image.name;images[name]=file('probe/'+name+'.rgba');
    assert.ok(images[name].equals(PNG.sync.read(file('probe/'+name+'.png')).data));
  }
  const result=validateRocketViewSweep(report,images,settings);
  assert.deepEqual(result.states.map(s=>s.gpu.medianMs),[6.22592,11.010048,14.548992]);
  assert.equal(result.states[2].passes['direct-tiled-light-transport'].medianMs,12.386304);
  for(const row of json('probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  assert.deepEqual(json('probe/final-progress.json').errors,[]);
  assert.match(file('stdout.log').toString(),/"pending":0/);
});
