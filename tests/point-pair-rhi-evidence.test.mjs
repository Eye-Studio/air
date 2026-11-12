import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readPointPairRhiEvidence} from '../tools/point-pair-rhi-evidence.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/point-pair-full-rhi-20261111/',import.meta.url),[]);
const read = name => evidence.blob(evidence.archive.cases.rhi.files[name]);
const verify = overrides => readPointPairRhiEvidence('',{read:async name => overrides?.[name] ?? read(name)});
const changedJson = (name, edit) => {
  const value = JSON.parse(read(name)); edit(value);
  return {[name]:Buffer.from(JSON.stringify(value))};
};

test('actual full RHI preserves exact images/HDR and failed comparability/transition gates',async()=>{
  assert.equal(evidence.manifest.sha256,'46843cac75579dec07e9dc19b91c10d33e482f7c222a73d6dfb55bea9fb7f6d9');
  const report = await verify();
  assert.deepEqual(report,evidence.manifest.result);
  assert.equal(report.accepted,false);
  assert.equal(report.horizonMaterialGain,true);
  assert.deepEqual(report.states.filter(s=>!s.accepted).map(s=>s.name),['sun-10-ground','sun-0-ground','sun-0-sky']);
  assert.ok(report.states.every(s=>s.medianRatio<1 && s.p95Ratio<1));
  assert.equal(report.pipelineUse.length,9);
  assert.ok(report.pipelineUse.every(p=>p.executed));
});

test('unexecuted candidate pipeline and changed source cannot be relabeled qualified',async()=>{
  await assert.rejects(verify(changedJson('probe/point-pair-runtime.json',v=>v.pipelines[2].setCounts.candidate=0)));
  await assert.rejects(verify(changedJson('probe/point-pair-runtime.json',v=>{
    v.pipelines[0].setCounts={canonical:-1,candidate:-1};
  })));
  const name='probe/point-pair-0-candidate.wgsl';
  await assert.rejects(verify({[name]:Buffer.concat([read(name),Buffer.from('\n// changed')])}));
});

test('paired state relabeling and ordinary view substitution reject',async()=>{
  await assert.rejects(verify(changedJson('probe/frame-pair-view-ground.json',v=>v.name='view-horizon')));
  await assert.rejects(verify({'probe/frame-pair-view-ground-0-canonical.rgba':read('probe/view-horizon.rgba')}));
});

test('raw HDR and displayed image corruption cannot hide behind PASS summaries',async()=>{
  const hdrName='probe/solar-pair-view-ground-0-canonical.hdr.bin',hdr=Buffer.from(read(hdrName));hdr[0]^=1;
  await assert.rejects(verify({[hdrName]:hdr}));
  const name='probe/frame-pair-view-ground-0-canonical.rgba',bytes=Buffer.from(read(name));bytes[0]^=1;
  await assert.rejects(verify({[name]:bytes}));
});

test('runtime allocations and overlapping source candidates fail closed',async()=>{
  await assert.rejects(verify(changedJson('probe/frame-pair-view-ground.json',v=>v.cohorts[1].counters[9].textures=1)));
  await assert.rejects(verify(changedJson('probe/frame-pair-view-ground.json',v=>v.cameraSolarMetadata=true)));
});

test('old nine-pipeline evidence cannot be relabeled as atmosphere-only selection',async()=>{
  await assert.rejects(verify(changedJson('probe/input-settings.json',v=>v.reliefActorContext=true)));
  await assert.rejects(verify(changedJson('probe/input-settings.json',v=>v.pairClockObservation=true)));
  await assert.rejects(verify(changedJson('probe/input-settings.json',v=>v.clockStateSelection='failed-controls-v1')));
  await assert.rejects(verify(changedJson('probe/frame-pair-view-ground.json',v=>v.pairClockObservation=true)));
  await assert.rejects(verify(changedJson('probe/input-settings.json',v=>v.pointPairAtmosphereOnly=true)));
  await assert.rejects(verify(changedJson('probe/point-pair-pipelines.json',v=>v.selectedEntryPoints=['atmosphereMain'])));
  await assert.rejects(verify(changedJson('probe/frame-pair-view-ground.json',v=>v.pointPairAtmosphereOnly=true)));
});
