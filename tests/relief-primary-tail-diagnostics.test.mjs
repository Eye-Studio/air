import test from 'node:test';
import assert from 'node:assert/strict';
import {loadAuthenticatedCapture} from './helpers/authenticated-capture.mjs';
import {decodeReliefTailTimestamps,summarizeReliefTailTimingSamples} from '../tools/relief-primary-tail-timings-evidence.mjs';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
import {verifyRocketRhiEvidence} from '../tools/rocket-rhi-evidence.mjs';
import {validateRocketViewSweep} from '../tools/rocket-rhi-view-evidence.mjs';
const c=loadAuthenticatedCapture('docs/evidence/relief-primary-tail-diagnostics-20261111');
const normal=loadAuthenticatedCapture('docs/evidence/relief-primary-tail-single-20261111');

test('actual diagnostic raw timestamp buffers recompute all stages and preserve ordinary final images',()=>{
  assert.equal(c.json('timings','owner.json').code,0);assert.equal(c.archive.promotion.approved,false);
  for(const path of ['probe/final-progress.json','probe/view-sweep.json']){
    assert.deepEqual(c.json('timings',path).errors,[]);assert.deepEqual(c.json('timings',path).diagnostics,[]);
  }
  for(const name of ['ground','horizon','sky']){
    const {samples}=c.json('timings','probe/tail-timings-'+name+'.json');
    for(const sample of samples)assert.deepEqual(decodeReliefTailTimestamps(c.file('timings','probe/tail-timestamps-'+sample.frame+'.bin')),
      {rawTimestamps:sample.rawTimestamps,stagesMs:sample.stagesMs});
    const result=summarizeReliefTailTimingSamples(samples);assert.equal(result.diagnosticOnly,true);
    if(name==='horizon')assert.ok(result.stages.advance.medianMs>10*result.stages.finish.medianMs);
    for(const kind of ['seed','prepare','advance','finish'])assert.ok(c.file('timings','probe/tail-'+kind+'.wgsl').equals(normal.file('optimized','probe/tail-'+kind+'.wgsl')));
    assert.ok(c.file('timings','probe/view-'+name+'.png').equals(normal.file('optimized','probe/view-'+name+'.png')));
  }
  assert.throws(()=>validateRocketViewSweep({}, {},c.json('timings','probe/input-settings.json')),/diagnostics/);
  assert.throws(()=>verifyRocketRhiEvidence({report:c.json('timings','probe/report.json')},{}),/diagnostics/);
});

test('actual paired advance controls retain full state identity and derive all timings from raw queries',()=>{
  const root=loadAuthenticatedCapture('docs/evidence/relief-root-context-20261111');
  const reference=root.file('seeded','probe/reference32768.bin');
  for(const run of ['camera','rounds']){
    const report=c.json(run,'probe/report.json'),initial=c.file(run,'probe/initial.bin'),indices=c.json(run,'probe/indices.json');
    assert.equal(c.json(run,'owner.json').code,0);assert.deepEqual(report.errors,[]);assert.equal(report.exact,true);
    assert.equal(indices.length,930);assert.equal(report.cohorts.length,6);
    assert.deepEqual(report.cohorts.map(v=>v.variant),[0,1,1,0,0,1]);
    const baseline=c.file(run,'probe/cohort-0.bin');
    for(const [i,cohort]of report.cohorts.entries()){
      assert.equal(cohort.cohort,i);assert.equal(cohort.samples.length,40);
      assert.ok(c.file(run,'probe/cohort-'+i+'.bin').equals(baseline));
      for(const sample of cohort.samples){
        const [a,b]=sample.raw.map(BigInt);assert.ok(b>=a&&b>0n);assert.equal(sample.gpuMs,Number(b-a)/1e6);
      }
    }
    for(let slot=0;slot<indices.length;slot++){
      const at=32+slot*112,ray=indices[slot],hit=reference.readFloatLE(ray*32)>=0;
      assert.equal(baseline.readUInt32LE(at+80),hit?1:2);
      assert.equal(baseline.readUInt32LE(at+72),reference.readUInt32LE(ray*32));
    }
    assert.ok(baseline.subarray(16+930*112).equals(initial.subarray(16+930*112)));
    for(const variant of [0,1])assert.deepEqual(report.summary[variant],summarizeMs(report.cohorts.filter(c=>c.variant===variant).flatMap(c=>c.samples.slice(12).map(s=>s.gpuMs))));
  }
  const rejected=c.file('camera','probe/wrong-origin.bin');assert.equal(rejected.readUInt32LE(12),1);assert.equal(rejected.readUInt32LE(112),3);
  assert.ok(c.file('rounds','probe/program-0.wgsl').equals(c.file('rounds','probe/program-1.wgsl')));
  assert.equal(c.json('rounds','probe/report.json').roundControl,true);
});
