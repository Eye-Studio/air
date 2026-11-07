import test from 'node:test';
import assert from 'node:assert/strict';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { analyzePrimaryCameraBatch } from '../tools/primary-camera-batch-analysis.mjs';
import { PRIMARY_REGIONAL_CANDIDATE_SHA256 } from '../tools/primary-regional-elision.mjs';
const e=verifiedEvidence(new URL('../docs/evidence/primary-regional-elision-20261107/',import.meta.url));
const baseline=verifiedEvidence(new URL('../docs/evidence/primary-camera-batch-20261107/',import.meta.url)).json('report.json');
test('Primary shared-kernel compiler gate passes but native timing gate explicitly fails',()=>{
  const times=[];
  for(const arm of ['before','candidate']){
    const rows=e.get(`compile-${arm}-stdout.log`).toString().trim().split(/\r?\n/).map(JSON.parse);
    const [p,r]=rows,g=e.json(`compile-${arm}-guard.json`);
    assert.equal(r.ok,true);assert.deepEqual(r.errors,[]);assert.deepEqual(r.diagnostics,[]);
    assert.equal(r.adapterInfo.isFallbackAdapter,false);assert.equal(p.stage,'trace');assert.equal(p.backend,'d3d12');
    assert.equal(p.mode,arm==='before'?'original':'candidate');assert.equal(p.candidateAdmission.ordinaryAccepted,false);
    assert.equal(g.exitCode,0);assert.equal(g.failure,null);assert.deepEqual(g.cleanupErrors,[]);
    assert.equal(g.clockPolicy,'unaltered');assert.equal(g.binarySha256,'58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f');
    times.push(r.timings.pipelineMs);
  }
  assert.deepEqual(times,[4705.0899,4742.8145]);assert.ok(times[1]/times[0]<=1.1);
  const report=e.json('native-report.json'),summary=analyzePrimaryCameraBatch(report,{expectedSourceSha:PRIMARY_REGIONAL_CANDIDATE_SHA256});
  assert.deepEqual(summary.viewMedianGpuMs,[.79672,5.9046400000000006,1.299104]);
  assert.ok(summary.controlDriftRatio>.63);assert.ok(summary.withinViewDriftRatios[1]>.57);
  assert.equal(summary.timingComparisonQualified,false);assert.equal(summary.orientationCostRatios,null);
  const guard=e.json('native-guard.json');assert.equal(guard.childId,15432);assert.equal(guard.exitCode,0);
  assert.equal(guard.failure,null);assert.deepEqual(guard.cleanupErrors,[]);
  for(let run=0;run<25;run++)assert.deepEqual(report.observations[run].planes,baseline.observations[run].planes);
  const comparison=e.json('comparison.json');
  assert.equal(comparison.allNativePlanesIdentical,true);assert.equal(comparison.afterControlRun,false);
  assert.equal(comparison.productionActivated,false);assert.equal(comparison.performanceAccepted,false);
});
