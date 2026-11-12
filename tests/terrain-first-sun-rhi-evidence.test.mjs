import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readPointPairRhiEvidence} from '../tools/point-pair-rhi-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/terrain-first-sun-full-rhi-20261112/',import.meta.url),[]);
const read=name=>e.blob(e.archive.cases.rhi.files[name]);
test('actual terrain-first full-frame images match but cost qualification fails',async()=>{
  const result=await readPointPairRhiEvidence('',{read:async name=>read(name),terrainFirstSun:true});
  assert.deepEqual(result,e.manifest.result);assert.equal(result.accepted,false);assert.equal(result.horizonMaterialGain,false);
  assert.deepEqual(result.states.filter(s=>!s.accepted).map(s=>s.name),['view-ground','sun-10-ground','sun--5-ground','sun--5-horizon']);
  const horizon=result.states.find(s=>s.name==='sun-0-horizon');
  assert.equal(horizon.canonical.medianMs,96.534528);assert.equal(horizon.candidate.medianMs,95.617024);
});
test('candidate kind and execution metadata cannot impersonate old elision evidence',async()=>{
  await assert.rejects(()=>readPointPairRhiEvidence('',{read:async name=>read(name)}));
  const settings=JSON.parse(read('probe/input-settings.json'));delete settings.terrainFirstSun;
  await assert.rejects(()=>readPointPairRhiEvidence('',{terrainFirstSun:true,read:async name=>name==='probe/input-settings.json'?Buffer.from(JSON.stringify(settings)):read(name)}));
});
