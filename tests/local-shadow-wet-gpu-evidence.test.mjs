import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readWetLocalShadowMethodExecution} from '../tools/local-emitter-output-evidence.mjs';
function capture(){
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-method-wet-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'dc60ff1646280ad0197fe51bdbe15dbc4f51723374159979a1a8ffb24456ae9d');
  const files=new Map(Object.entries(e.archive.cases.wet.files).map(([name,ref])=>[name,e.blob(ref)]));
  return{files,read:async name=>{assert.ok(files.has(name),name);return files.get(name);}};
}
test('wet combined method3 preserves all1024B records/four leaves against a fresh retained baseline',async()=>{
  const c=capture(),r=await readWetLocalShadowMethodExecution(c.read);
  assert.equal(r.wet,true);assert.equal(r.stride,1024);assert.equal(r.capacity,4);
  assert.equal(r.completeScratchExact,true);assert.equal(r.positiveLightAndShadow,true);assert.equal(r.states.length,8);
  assert.equal(r.records[1].sha256,'4196f547f43fbcf8ce8511c8e9ade9d9c89347d6ec9fa28e2a655ff3e9e5dc4f');
});
test('wet verifier rejects candidate payload and fixed uniform mutations',async()=>{
  for(const name of ['probe/execution-ambient-candidate.bin','probe/execution-ambient-uniform.bin']){
    const c=capture(),bytes=Buffer.from(c.files.get(name));bytes[0]^=1;c.files.set(name,bytes);
    await assert.rejects(readWetLocalShadowMethodExecution(c.read));
  }
});
