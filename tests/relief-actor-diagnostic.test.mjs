import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyActorDiagnostic} from '../tools/pack-relief-actor-diagnostic.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-actor-failure-20261112/',import.meta.url),[]);
const read=name=>e.blob(e.archive.cases.actor.files[name]);
test('actual actor diagnostic localizes every root case to invalid coordinates',async()=>{
  assert.deepEqual(await verifyActorDiagnostic(read),e.manifest.result);
  const shader=read('probe/shader.wgsl').toString();
  assert.ok(!shader.includes('fn globalReliefField('));assert.ok(!shader.includes('fn airReliefFieldBounds('));
});
test('diagnostic tag, poisoned tail, source and input mutations reject',async()=>{
  for(const [name,offset]of [['probe/actual.bin',64],['probe/actual.bin',80],['probe/shader.wgsl',100],['probe/input.bin',0]]){
    const bytes=Buffer.from(read(name));bytes[offset]^=1;
    await assert.rejects(()=>verifyActorDiagnostic(n=>n===name?bytes:read(n)));
  }
});
