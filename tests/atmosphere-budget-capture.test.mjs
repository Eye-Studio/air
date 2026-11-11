import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateAtmosphereBudgetPair} from '../tools/atmosphere-budget-evidence.mjs';
import {validateRocketSunElevationCapture} from '../tools/rocket-sun-elevation-evidence.mjs';
const root=new URL('../docs/evidence/atmosphere-query-budget-20261111/',import.meta.url);
const {manifest,archive,blob}=loadRocketEvidence(root,[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
assert.equal(manifest.sha256,'1d3edfd19a68ca3beeb6ae57509972d7e075d75ccec16db5d8a214a3a5bc8aa4');
const file=name=>blob(archive.cases['same-frame-hdr'].files[name]);
const json=name=>JSON.parse(file(name));
function input(){
  const baseline=json('probe/view-sweep.json'),report=json('probe/sun-sweep.json'),images={};
  for(const s of [...baseline.states,...report.states])images[s.image.name]=file('probe/'+s.image.name+'.rgba');
  return {owner:json('owner.json'),fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),
    prepared:json('probe/prepared-status.json'),baseline,report,images};
}
test('actual default-off atmosphere candidate has twelve exact same-frame stored HDR pairs',()=>{
  const v=input();assert.equal(v.owner.pid,29100);
  assert.throws(()=>validateRocketSunElevationCapture(v),'Canonical admission must reject opt-in budget source');
  const result=validateRocketSunElevationCapture(v,{budgeted:true});
  assert.equal(result.states.find(s=>s.elevation===0&&s.name==='ground').gpu.medianMs,2.818048);
  const canonicalSource=file('probe/budget-canonical-atmosphere.wgsl');
  const candidateSource=file('probe/budget-candidate-atmosphere.wgsl');
  for(const s of [...v.baseline.states,...v.report.states]){
    const name=s.image.name;
    const r=validateAtmosphereBudgetPair({name,report:json('probe/hdr-'+name+'.json'),
      baseline:file('probe/hdr-'+name+'-canonical.bin'),candidate:file('probe/hdr-'+name+'-candidate.bin'),
      canonicalSource,candidateSource});
    assert.equal(r.exact,true);
  }
  for(const row of json('probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  assert.deepEqual(json('probe/final-progress.json').errors,[]);
});
test('actual candidate cannot qualify changed budget, incomplete source or omitted solar state',()=>{
  for(const mutate of [
    v=>{v.settings.atmosphereQueryBudget=0;},v=>{v.prepared.core.state='pending';},
    v=>{v.owner.passed=false;},v=>{v.report.states.pop();},
  ]){const v=input();mutate(v);assert.throws(()=>validateRocketSunElevationCapture(v,{budgeted:true}));}
});
test('first paired owner remains failed on sub-quantum sky intervals with raw timestamps retained',()=>{
  const failed=archive.cases['paired-quantization-failed'].files;
  const owner=JSON.parse(blob(failed['owner.json']));assert.equal(owner.passed,false);assert.equal(owner.pid,6024);
  const report=JSON.parse(blob(failed['probe/pair-view-sky-failed.json']));assert.equal(report.passed,false);
  const raw=blob(failed['probe/pair-view-sky-failed.bin']);assert.equal(raw.length,384);
  assert.ok(Array.from({length:24},(_,i)=>raw.readBigUInt64LE(i*16+8)-raw.readBigUInt64LE(i*16)).includes(0n));
  assert.equal(report.resourcesClosed,true);
});
