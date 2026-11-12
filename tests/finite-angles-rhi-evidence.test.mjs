import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readPointPairRhiEvidence} from '../tools/point-pair-rhi-evidence.mjs';
test('finite-angle reader cannot relabel old terrain-first evidence or compose candidate kinds',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/terrain-first-sun-full-rhi-20261112/',import.meta.url),[]);
  const read=async name=>e.blob(e.archive.cases.rhi.files[name]);
  await assert.rejects(()=>readPointPairRhiEvidence('',{read,finiteAnglesRhi:true}));
  await assert.rejects(()=>readPointPairRhiEvidence('',{read,finiteAnglesRhi:true,terrainFirstSun:true}));
});
test('actual finite-angle RHI keeps exact images but fails frozen frame-cost gates',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/finite-angles-full-rhi-20261112/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'254f0f7baefdf63f12ac6929dab022f25a5fa6cc96f9796939e937c3cf0da882');
  const read=async name=>e.blob(e.archive.cases.rhi.files[name]);
  const r=await readPointPairRhiEvidence('',{read,finiteAnglesRhi:true});
  assert.deepEqual(r,e.manifest.result);assert.equal(r.accepted,false);assert.equal(r.horizonMaterialGain,false);
  assert.deepEqual(r.states.filter(s=>!s.accepted).map(s=>s.name),
    ['view-ground','view-sky','sun-10-ground','sun-10-horizon','sun-0-horizon']);
  assert.ok(r.states.every(s=>s.measurementComparable));
  assert.equal(r.states[0].medianRatio,1.3125);
  const horizon=r.states.find(s=>s.name==='sun-0-horizon');
  assert.equal(horizon.canonical.medianMs,89.063424);assert.equal(horizon.candidate.medianMs,94.633984);
  assert.equal(r.pipelineUse.length,1);assert.equal(r.pipelineUse[0].entryPoint,'atmosphereMain');
  await assert.rejects(()=>readPointPairRhiEvidence('',{read}));
  const settings=JSON.parse(await read('probe/input-settings.json'));delete settings.finiteAnglesRhi;
  await assert.rejects(()=>readPointPairRhiEvidence('',{finiteAnglesRhi:true,read:async n=>
    n==='probe/input-settings.json'?Buffer.from(JSON.stringify(settings)):read(n)}));
});
