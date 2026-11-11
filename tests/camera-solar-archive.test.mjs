import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateCameraSolarMetadata} from '../tools/camera-solar-evidence.mjs';
import {validateAtmosphereFramePair} from '../tools/atmosphere-budget-evidence.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('actual owner6756 retains exact HDR/images and failed full-frame performance gates',()=>{
  const {archive,blob}=loadRocketEvidence(new URL('../docs/evidence/camera-solar-metadata-20261111/',import.meta.url),[
    ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
    ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
    ['../atmosphere-query-budget-20261111/capture.json.gz','1978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb'],
  ]);
  const record=archive.cases['full-frame-abbaab'];
  const file=name=>blob(record.files[name]),json=name=>JSON.parse(file(name));
  const owner=json('owner.json');assert.equal(owner.pid,6756);assert.equal(owner.code,0);
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(json('probe/input-settings.json').cameraSolarMetadata,true);
  const names=['view-ground','view-horizon','view-sky',...[10,0,-5].flatMap(e=>['ground','horizon','sky'].map(v=>'sun-'+e+'-'+v))];
  const timings=[];
  for(const name of names){
    const frame=json('probe/frame-pair-'+name+'.json'),images={};assert.equal(frame.cameraSolarMetadata,true);
    let baseline;
    for(const cohort of frame.cohorts){
      images[cohort.image.name]=file('probe/'+cohort.image.name+'.rgba');
      const h=cohort.hdr,bytes=file('probe/'+h.name+'.hdr.bin'),metadata=file('probe/'+h.name+'.metadata.bin');
      assert.equal(h.sha256,record.files['probe/'+h.name+'.hdr.bin'].sha256);
      assert.equal(h.metadataSha256,record.files['probe/'+h.name+'.metadata.bin'].sha256);
      validateCameraSolarMetadata(metadata,cohort.role);baseline??=bytes;assert.ok(baseline.equals(bytes));
      const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate:bytes});
      assert.deepEqual(frame.hdrAnalyses[cohort.index],{index:cohort.index,role:cohort.role,analysis});assert.equal(analysis.status,'PASS');
    }
    timings.push(validateAtmosphereFramePair(frame,images));
  }
  assert.deepEqual(timings.filter(t=>!t.accepted).map(t=>t.name),['sun-10-ground','sun-0-ground','sun--5-ground']);
  const ground=timings.find(t=>t.name==='sun-0-ground'),sky=timings.find(t=>t.name==='sun-0-sky');
  assert.ok(ground.medianRatio>2);assert.ok(sky.medianRatio<.25);
  const final=json('probe/final-progress.json');assert.deepEqual(final.errors,[]);assert.deepEqual(final.diagnostics,[]);
  for(const name of ['setup-localhost-failed','setup-vm-failed']){
    const failed=JSON.parse(blob(archive.cases[name].files['owner.json']));assert.equal(failed.code,1);assert.equal(failed.passed,false);
  }
});

test('actual primary-demand owner19492 fixes ground while retaining the noon P95 failure',()=>{
  const {archive,parents,blob}=loadRocketEvidence(new URL('../docs/evidence/camera-solar-demand-20261111/',import.meta.url),[
    ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
    ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
    ['../atmosphere-query-budget-20261111/capture.json.gz','1978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb'],
    ['../camera-solar-metadata-20261111/capture.json.gz','4d53e5159e0401a9f75978a2ff2f46384e6ef3606d66a3cefb81595ffbc56751'],
  ]);
  const record=archive.cases['full-frame-primary-demand'],prior=parents[2].cases['full-frame-abbaab'];
  const file=name=>blob(record.files[name]),json=name=>JSON.parse(file(name));
  const owner=json('owner.json');assert.equal(owner.pid,19492);assert.equal(owner.passed,true);assert.equal(owner.code,0);
  assert.equal(owner.deadlineExpired,false);assert.equal(record.files['probe/global-relief.bin'].sha256,prior.files['probe/global-relief.bin'].sha256);
  const names=['view-ground','view-horizon','view-sky',...[10,0,-5].flatMap(e=>['ground','horizon','sky'].map(v=>'sun-'+e+'-'+v))];
  const timings=[];let skipped=0,cached=0;
  for(const name of names){
    const frame=json('probe/frame-pair-'+name+'.json'),images={};assert.equal(frame.cameraSolarPrimaryDemand,true);
    let baseline;
    for(const cohort of frame.cohorts){
      images[cohort.image.name]=file('probe/'+cohort.image.name+'.rgba');
      const h=cohort.hdr,bytes=file('probe/'+h.name+'.hdr.bin'),metadata=file('probe/'+h.name+'.metadata.bin');
      assert.equal(h.primaryDemand,true);assert.equal(h.sha256,record.files['probe/'+h.name+'.hdr.bin'].sha256);
      assert.equal(h.metadataSha256,record.files['probe/'+h.name+'.metadata.bin'].sha256);
      validateCameraSolarMetadata(metadata,cohort.role,{primaryDemand:true});
      if(cohort.role==='candidate'){skipped+=Number(metadata.readFloatLE(12)===2);cached+=Number(metadata.readFloatLE(12)===1);}
      baseline??=bytes;assert.ok(baseline.equals(bytes));
      const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate:bytes});assert.equal(analysis.status,'PASS');
      assert.deepEqual(frame.hdrAnalyses[cohort.index],{index:cohort.index,role:cohort.role,analysis});
    }
    timings.push(validateAtmosphereFramePair(frame,images));
    assert.ok(file('probe/'+name+'.rgba').equals(blob(prior.files['probe/'+name+'.rgba'])));
  }
  assert.equal(skipped,12);assert.equal(cached,24);
  assert.deepEqual(timings.filter(t=>!t.accepted).map(t=>t.name),['view-horizon']);
  assert.equal(timings.find(t=>t.name==='sun-0-ground').medianRatio,1);
  assert.ok(timings.find(t=>t.name==='sun-0-sky').medianRatio<.24);
});
