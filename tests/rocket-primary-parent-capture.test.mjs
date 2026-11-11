import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {loadAuthenticatedCapture} from './helpers/authenticated-capture.mjs';
import {validatePrimaryPairedEvidence} from '../tools/rocket-primary-paired-evidence.mjs';
const capture=loadAuthenticatedCapture('docs/evidence/rocket-primary-parent-paired-20261111');
const {file,json}=capture,report=json('paired','probe/primary-paired.json'),settings=json('paired','probe/input-settings.json');

test('actual ABBAAB gains15percent horizon cost but fails the original exact-image gate',()=>{
  const images=Object.fromEntries(report.cohorts.flatMap(c=>c.states.map(s=>[s.image.name,PNG.sync.read(file('paired','probe/'+s.image.name+'.png')).data])));
  const derived=validatePrimaryPairedEvidence(report,images,settings);assert.deepEqual(derived,json('paired','derived.json'));
  assert.equal(derived.variants.baseline.horizon.gpu.medianMs,7.274496);
  assert.equal(derived.variants.candidate.horizon.gpu.medianMs,6.160384);
  assert.equal(derived.differences.horizon.changedPixels,5593);assert.equal(derived.differences.horizon.maxDelta,70);
  assert.equal(derived.gates.horizonGain,true);assert.equal(derived.gates.otherViewsNonregression,true);
  assert.equal(derived.gates.imageParity,false);assert.equal(derived.passed,false);assert.equal(capture.archive.promotion.approved,false);
});
test('actual shader modules change trace only, with unchanged canonical1024 iteration ceiling',()=>{
  const owner=json('paired','owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const records=json('paired','probe/primary-paired-module-records.json'),trace=records.filter(r=>r.trace);
  assert.deepEqual(trace.map(r=>r.primaryParentDirectionalBounds),[false,true]);
  const base=new Set(records.filter(r=>!r.primaryParentDirectionalBounds&&!r.trace).map(r=>r.sha256));
  for(const r of records.filter(r=>r.primaryParentDirectionalBounds&&!r.trace))assert.ok(base.has(r.sha256));
  for(const r of records){
    const source=file('paired','probe/primary-paired-module-'+r.sha256+'.wgsl').toString();
    // This historical field logged JS UTF16 length, not UTF8 byte length.
    assert.equal(source.length,r.bytes);
    if(r.trace){assert.equal(source.includes('fn parentERPDirectionalTrace'),r.primaryParentDirectionalBounds);assert.match(source,/let stepLimit = 1024;/);}
  }
  assert.equal(json('paired','naga.json').length,8);
});
