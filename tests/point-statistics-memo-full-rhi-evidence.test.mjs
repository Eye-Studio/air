import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readPointPairRhiEvidence} from '../tools/point-pair-rhi-evidence.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/point-statistics-memo-full-rhi-20261115/',import.meta.url),[]);
const read=name=>evidence.blob(evidence.archive.cases.rhi.files[name]);
const verify=overrides=>readPointPairRhiEvidence('',{pointStatisticsMemo:true,read:async name=>overrides?.[name]??read(name)});
const edit=(name,change)=>{const value=JSON.parse(read(name));change(value);return {[name]:Buffer.from(JSON.stringify(value))};};

test('actual complete-frame memo trial preserves images but fails unmodified cost gates',async()=>{
  assert.equal(evidence.manifest.sha256,'f991a40fb16e569b97c850fa59c205353352891152869adff74ce499616e716f');
  const result=await verify();assert.deepEqual(result,evidence.manifest.result);
  assert.equal(result.accepted,false);assert.equal(result.horizonMaterialGain,false);
  assert.equal(result.states.length,12);assert.equal(result.pipelineUse.length,1);
  assert.equal(result.pipelineUse[0].entryPoint,'atmosphereMain');
  const horizon=result.states.find(x=>x.name==='sun-0-horizon');
  assert.equal(horizon.canonical.medianMs,214.564864);assert.equal(horizon.candidate.medianMs,234.160128);
  assert.ok(horizon.measurementComparable);assert.ok(horizon.medianRatio>1.09);
});
test('memo evidence rejects absent execution, budget mixing and changed raw HDR',async()=>{
  await assert.rejects(verify(edit('probe/point-pair-runtime.json',j=>{j.pipelines[0].setCounts.candidate=0;})));
  await assert.rejects(verify(edit('probe/input-settings.json',j=>{j.atmosphereQueryBudget=1e-4;})));
  const name='probe/solar-pair-view-ground-0-canonical.hdr.bin',bytes=Buffer.from(read(name));bytes[0]^=1;
  await assert.rejects(verify({[name]:bytes}));
});
