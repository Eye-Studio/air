import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyCharacterRootQueryEvidence} from '../tools/character-root-query-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/character-root-query-20261111/',import.meta.url),[]);
const refs=e.archive.cases.query.files,read=n=>{assert.ok(refs[n],n);return e.blob(refs[n]);};
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
test('actual RTX root uniform queries retain all full-model and fallback output bytes',()=>{
  assert.equal(e.manifest.sha256,'3806106a6c7d4e9b27812fb227beffd9f6895736433e618c451e371ded364175');
  assert.deepEqual(verifyCharacterRootQueryEvidence(read,selector),e.manifest.result);
  assert.ok(read('probe/builder-source.mjs').equals(readFileSync(new URL('../shaders/webgpu/character-root-uniform.mjs',import.meta.url))));
});
test('raw query verification rejects changed outputs, query metadata, and candidate source',()=>{
  for(const name of ['probe/actor-0-base0-candidate.bin','probe/actor-0-base0-input.bin','probe/candidate-0.wgsl']){
    const changed=Buffer.from(read(name));changed[0]^=1;
    assert.throws(()=>verifyCharacterRootQueryEvidence(n=>n===name?changed:read(n),selector));
  }
});
test('raw query verification rejects claimed success with missing cleanup or failed owner',()=>{
  for(const [name,key,value]of [['probe/report.json','resourcesDestroyed',4],['owner.json','code',1]]){
    const changed=JSON.parse(read(name));changed[key]=value;
    assert.throws(()=>verifyCharacterRootQueryEvidence(n=>n===name?Buffer.from(JSON.stringify(changed)):read(n),selector));
  }
});
