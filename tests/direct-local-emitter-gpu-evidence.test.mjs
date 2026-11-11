import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyDirectLocalEmitterCapture} from '../tools/direct-local-emitter-evidence.mjs';

function capture() {
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-method-direct-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'70a897d903b52ef3373f094426b8530766e4e5f01b834e59f67da6c41aa2ba4a');
  const files=new Map(Object.entries(e.archive.cases.direct.files).map(([name,ref])=>[name,e.blob(ref)]));
  return {files,read:async name=>{assert.ok(files.has(name),name);return files.get(name);}};
}
test('Direct analytic GPU archive preserves exact outputs and positive light/shadow witnesses',async()=>{
  const c=capture(),result=await verifyDirectLocalEmitterCapture(c.read);
  assert.equal(result.passed,true);assert.equal(result.cases,8);
  assert.equal(result.records[0].sha256,'2ed0bde53b501c175a9e6f910bdec049e9ecb779b4aedae3e178a71b2a969cbd');
  assert.equal(result.records[1].sha256,'e34c69367340669b34dbef01c036fe71cb23b15942069472a6de11dd98a0cc58');
});
test('Direct raw verification rejects changed candidate bytes and uniform recipe',async()=>{
  for(const name of ['probe/execution-ambient-candidate.bin','probe/execution-ambient-uniform.bin']) {
    const c=capture(),changed=Buffer.from(c.files.get(name));changed[0]^=1;c.files.set(name,changed);
    await assert.rejects(verifyDirectLocalEmitterCapture(c.read));
  }
});
