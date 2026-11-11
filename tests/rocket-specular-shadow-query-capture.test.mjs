import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateRocketSpecularShadowQueryCapture,validateRocketUiLightingCapture} from '../tools/rocket-camera-residency-evidence.mjs';
import {compareRocketSpecularLightControls} from '../tools/rocket-specular-light-evidence.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/',import.meta.url),[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
const files=evidence.archive.cases['idle-v1'].files;
const bytes=path=>evidence.blob(files[path]),json=path=>JSON.parse(bytes(path));
function input(name='idle-v1'){
  const own=evidence.archive.cases[name].files;
  const bytes=path=>evidence.blob(own[path]),json=path=>JSON.parse(bytes(path));
  const b=bytes('probe/global-relief.bin'),images={};
  for(const name of ['ground','horizon','sky']){
    images['view-'+name]=PNG.sync.read(bytes('probe/view-'+name+'.png')).data;
    assert.ok(images['view-'+name].equals(bytes('probe/view-'+name+'.rgba')));
  }
  return{fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),
    prepared:json('probe/prepared-status.json'),owner:json('owner.json'),
    packet:new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)),
    report:json('probe/view-sweep.json'),uiLightingProfile:json('probe/authored-ui-lighting.json'),images};
}

test('actual idle candidate validates full pair field, ready pipelines, sources, three images and GPU samples',()=>{
  const raw=input(),result=validateRocketSpecularShadowQueryCapture(raw);
  assert.equal(result.specularLocalShadowQueries,true);
  assert.equal(raw.owner.pid,17080);assert.equal(raw.owner.elapsedMs,312376.6);
  assert.deepEqual(result.views.states.map(s=>s.gpu.medianMs),[5.636096,11.272192,2.686976]);
  assert.equal(raw.settings.frame.playerLightIntensity,0);
  for(const row of json('probe/source-provenance.json').files)evidence.blob(evidence.archive.sources[row.sha256]);
  for(const row of raw.uiLightingProfile.sources)evidence.blob(evidence.archive.sources[row.sha256]);
  const log=bytes('stdout.log').toString();
  assert.match(log,/ready specularLighting \(410 ms\)/);
  assert.match(log,/ready specularShadowQuery \(75159 ms\)/);
  assert.match(log,/ready specularSolarLighting \(67089 ms\)/);
  assert.match(log,/pending":0/);
  assert.deepEqual(json('probe/witness.json').errors,[]);
  assert.deepEqual(json('probe/witness.json').diagnostics,[]);
});

test('all three raw images exactly match retained canonical UI control; sequential timings are not a paired performance gate',()=>{
  const reference=evidence.parents[1].cases.uiLighting.files;
  for(const name of ['ground','horizon','sky']){
    const path='probe/view-'+name+'.rgba';assert.ok(bytes(path).equals(evidence.blob(reference[path])));
  }
  assert.equal(json('probe/input-settings.json').specularLightControls,undefined,'This first capture did not run active emitter controls');
});

test('candidate cannot masquerade as ordinary UI capture or pass without its explicit marker',()=>{
  assert.throws(()=>validateRocketUiLightingCapture(input()),/Specular query diagnostic/);
  const raw=input();delete raw.settings.specularLocalShadowQueries;
  assert.throws(()=>validateRocketSpecularShadowQueryCapture(raw));
});

test('shared-tail actual GPU capture retains idle fidelity and ten completed active-light controls',()=>{
  const raw=input('planned-v2'),result=validateRocketSpecularShadowQueryCapture(raw);
  assert.equal(raw.owner.pid,25656);assert.equal(raw.owner.elapsedMs,221382.5987);
  assert.equal(result.specularLocalShadowQueries,true);
  const own=evidence.archive.cases['planned-v2'].files;
  const read=path=>evidence.blob(own[path]);
  const log=read('stdout.log').toString();
  assert.match(log,/ready specularShadowQuery \(5533 ms\)/);
  assert.match(log,/ready specularLighting \(439 ms\)/);
  for(const name of ['ground','horizon','sky'])assert.ok(read('probe/view-'+name+'.rgba').equals(bytes('probe/view-'+name+'.rgba')));
  const controls=JSON.parse(read('probe/specular-light-controls.json'));
  assert.equal(controls.states.length,10);assert.deepEqual(controls.errors,[]);assert.deepEqual(controls.diagnostics,[]);
  for(const state of controls.states){
    assert.equal(state.gpu.length,40);assert.equal(state.cpu.length,28);assert.equal(state.counters.length,28);
    const image=PNG.sync.read(read('probe/'+state.image.name+'.png')).data;
    assert.ok(image.equals(read('probe/'+state.image.name+'.rgba')));
  }
  assert.ok(read('probe/specular-light-0.rgba').equals(read('probe/specular-light-6.rgba')));
});

function controls(name){
  const own=evidence.archive.cases[name].files,read=path=>evidence.blob(own[path]);
  const report=JSON.parse(read('probe/specular-light-controls.json'));
  const images=Object.fromEntries(report.states.map(state=>{
    const raw=read('probe/'+state.image.name+'.rgba');
    assert.ok(raw.equals(PNG.sync.read(read('probe/'+state.image.name+'.png')).data));
    return[state.image.name,raw];
  }));
  return{report,images};
}

test('actual canonical reference qualifies fidelity but observed active costs reject promotion',()=>{
  const raw=input('canonical-light-reference');validateRocketUiLightingCapture(raw);
  assert.equal(raw.owner.pid,22816);assert.equal(raw.owner.elapsedMs,319683.3158);
  const reference=controls('canonical-light-reference'),candidate=controls('planned-v2');
  const result=compareRocketSpecularLightControls(reference.report,candidate.report,reference.images,candidate.images);
  const receipt=JSON.parse(readFileSync(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/light-comparison.json',import.meta.url)));
  assert.deepEqual(result,receipt);assert.equal(result.observedOverFivePercent,true);assert.equal(result.promotionAccepted,false);
  assert.equal(result.states[3].medianRatio,1.2879377431906616);
  assert.deepEqual(result.witnesses,{reference:369754,candidate:369754});
  for(const row of JSON.parse(evidence.blob(evidence.archive.cases['canonical-light-reference'].files['probe/source-provenance.json'])).files)
    evidence.blob(evidence.archive.sources[row.sha256]);
});

test('active evidence rejects altered sample modes, packet, missing samples and changed output',()=>{
  const reference=controls('canonical-light-reference'),candidate=controls('planned-v2');
  for(const change of [
    value=>{value.states[0].shadowMode=3;},value=>{value.packet.lineLightP0[0]+=1;},
    value=>{value.states[0].gpu.pop();},value=>{value.states[0].image.sha256='0'.repeat(64);},
  ]){
    const report=structuredClone(candidate.report);change(report);
    assert.throws(()=>compareRocketSpecularLightControls(reference.report,report,reference.images,candidate.images));
  }
});

test('absent-character demand omission retains all ten canonical images and records remaining rejection',()=>{
  const raw=input('demand-v3');validateRocketSpecularShadowQueryCapture(raw);
  assert.equal(raw.owner.pid,4848);assert.equal(raw.owner.elapsedMs,219932.5522);
  const own=evidence.archive.cases['demand-v3'].files,read=path=>evidence.blob(own[path]);
  const log=read('stdout.log').toString();
  assert.match(log,/ready specularShadowQuery \(5250 ms\)/);
  assert.match(log,/ready specularLighting \(497 ms\)/);
  for(const row of JSON.parse(read('probe/source-provenance.json')).files)evidence.blob(evidence.archive.sources[row.sha256]);
  const reference=controls('canonical-light-reference'),candidate=controls('demand-v3');
  const result=compareRocketSpecularLightControls(reference.report,candidate.report,reference.images,candidate.images);
  const receipt=JSON.parse(readFileSync(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/demand-comparison.json',import.meta.url)));
  assert.deepEqual(result,receipt);assert.equal(result.observedOverFivePercent,true);assert.equal(result.promotionAccepted,false);
  assert.equal(result.states[0].medianRatio,1.0631768953068592);
  assert.equal(result.states[3].candidate.medianMs,17.432576);
  assert.equal(result.states[9].candidate.medianMs,10.092544);
  for(const name of ['ground','horizon','sky'])assert.ok(read('probe/view-'+name+'.rgba').equals(bytes('probe/view-'+name+'.rgba')));
});
