import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyActorDiagnostic} from '../tools/pack-relief-actor-diagnostic.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-coordinate-failure-20261112/',import.meta.url),[]);
const read=name=>e.blob(e.archive.cases.actor.files[name]);
test('actual root coordinate trace isolates latitude failure without changing numeric source',async()=>{
  const result=await verifyActorDiagnostic(read,{coordinateDiagnostic:true});
  assert.deepEqual(result,e.manifest.result);assert.equal(result.reasons[3],273);
  assert.equal(result.invalid.h,0);assert.equal(result.invalid.correction,0);
  assert.equal(result.invalid.longitude,0);assert.equal(result.invalid.latitude,273);
});
test('coordinate trace cannot pass actor admission; altered reason or intermediate rejects',async()=>{
  await assert.rejects(()=>verifyActorDiagnostic(read));
  for(const offset of [68,80]){const bytes=Buffer.from(read('probe/actual.bin'));bytes[offset]^=1;
    await assert.rejects(()=>verifyActorDiagnostic(n=>n==='probe/actual.bin'?bytes:read(n),{coordinateDiagnostic:true}));}
});
