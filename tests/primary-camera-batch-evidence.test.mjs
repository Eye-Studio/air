import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { analyzePrimaryCameraBatch } from '../tools/primary-camera-batch-analysis.mjs';
import { createRetainedPrimaryBatchPlan } from '../tools/retained-primary-batch-plan.mjs';
const e=verifiedEvidence(new URL('../docs/evidence/primary-camera-batch-20261107/',import.meta.url),8*1024*1024);
const old=verifiedEvidence(new URL('../docs/evidence/retained-primary-profile-20261107/',import.meta.url),8*1024*1024);
const report=e.json('report.json');
const sha=b=>createHash('sha256').update(b).digest('hex');
test('one-submit camera batch has exact controls, finite full-view outputs and qualified native intervals',()=>{
  const summary=analyzePrimaryCameraBatch(report);
  assert.deepEqual(summary.viewMedianGpuMs,[.80576,6.05504,.80672]);
  assert.ok(summary.controlDriftRatio<.002);assert.equal(summary.timingComparisonQualified,true);
  assert.ok(summary.orientationCostRatios.every(r=>r>7.5));
  assert.equal(summary.performanceAccepted,false);assert.equal(summary.fps,null);
  for(let plane=0;plane<4;plane++){
    const reference=old.get(`primary-hit${plane}.bin`),horizon=e.get(`horizon-hit${plane}.bin`),word=plane===0?4:2;
    assert.equal(reference.length,horizon.length);
    for(let i=0;i<horizon.length;i+=word){const v=word===4?horizon.readUInt32LE(i):horizon.readUInt16LE(i);const mask=word===4?0x7f800000:0x7c00;assert.notEqual(v&mask,mask);}
    for(const row of report.observations.slice(1))assert.equal(row.planes[plane].sha256,sha(row.view==='horizon'?horizon:reference));
    assert.equal(report.observations[0].planes[plane].sha256,old.json('report.json').observations[0].planes[plane].sha256);
  }
  const guard=e.json('guard.json');
  assert.equal(guard.childId,34400);assert.equal(guard.exitCode,0);assert.equal(guard.failure,null);
  assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.jobBytes,6*1024**3);
  assert.equal(guard.wallSeconds,120);assert.equal(guard.clockPolicy,'unaltered');
});
test('camera plan regenerates exact nine-word-only scope from retained uniform data',()=>{
  const scene=verifiedEvidence(new URL('../docs/evidence/point-shell-observer-20261107/',import.meta.url)).get('scene.bin');
  const plan=createRetainedPrimaryBatchPlan(scene);
  // JSON metadata spells -0 as 0; the encoded byte packets preserve its bits.
  assert.deepEqual(JSON.parse(JSON.stringify(plan)),e.json('camera-plan.json'));
  assert.equal(plan.camera.cameraHeight,370);assert.equal(plan.camera.ordinaryFrame,false);
});
test('forged timing, ordering, restoration and frame-scope reports reject',()=>{
  for(const change of [r=>r.submissions=2,r=>r.mapCalls=25,r=>r.ordinaryFrame=true,r=>r.performanceAccepted=true,
    r=>r.observations[10].view='before',r=>r.observations[24].planes[0].sha256='0'.repeat(64),
    r=>r.observations[1].gpuMs=0,r=>r.requiredDriftRatio=.5,r=>r.viewMedianGpuMs[1]=1]){
    const r=structuredClone(report);change(r);assert.throws(()=>analyzePrimaryCameraBatch(r));
  }
});
