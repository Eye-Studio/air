import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readQualifiedAtmosphereSync} from '../tools/qualified-atmosphere-sync-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/qualified-atmosphere-source-sync-20261115/',import.meta.url),[]);
const read=name=>e.blob(e.archive.cases.rhi.files[name]);
const verify=overrides=>readQualifiedAtmosphereSync('',{read:async name=>overrides?.[name]??read(name)});
test('restored shared atmosphere executes all12 states with exact same-frame HDR',async()=>{
  const result=await verify();assert.deepEqual(result,e.manifest.result);
  assert.equal(result.sourceCompatible,true);assert.equal(result.allHdrExact,true);
  assert.equal(result.performanceAccepted,false);assert.equal(result.pairs.length,12);
  const ground=result.states.find(s=>s.name==='sun-0-ground');
  assert.equal(ground.frameMs,2.883584);assert.equal(ground.atmosphereMs,.196608);
});
test('restored-source evidence rejects corrupted shader, raw HDR and failed owner',async()=>{
  for(const name of ['probe/budget-candidate-atmosphere.wgsl','probe/hdr-sun-0-ground-candidate.bin']){
    const bytes=Buffer.from(read(name));bytes[0]^=1;await assert.rejects(verify({[name]:bytes}));
  }
  const owner=JSON.parse(read('owner.json'));owner.passed=false;
  await assert.rejects(verify({'owner.json':Buffer.from(JSON.stringify(owner))}));
});
