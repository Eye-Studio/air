import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyCharacterRootQueryEvidence,verifyCharacterRootGuardEvidence} from '../tools/character-root-query-evidence.mjs';
import {verifyLocalShadowRhi} from '../tools/local-shadow-method-rhi-evidence.mjs';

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
test('different-bounds control detects removal of the actual source-base guard on RTX',()=>{
  const g=loadRocketEvidence(new URL('../docs/evidence/character-root-guard-20261111/',import.meta.url),[]);
  assert.equal(g.manifest.sha256,'2acfc333cd77c42d6387f5cf3efebbc1d0e5da1f750a9d959335aa1d224751eb');
  const refs=g.archive.cases.query.files,get=n=>{assert.ok(refs[n]);return g.blob(refs[n]);};
  assert.deepEqual(verifyCharacterRootGuardEvidence(get,selector),g.manifest.result);
  assert.equal(g.manifest.result.guardWitnesses,278);
  for(const name of ['probe/different-root-base0-duplicate-packet.bin','probe/different-root-base0-input.bin','probe/different-root-base0-broken.bin']){
    const replacement=name.endsWith('-broken.bin')?get(name.replace('-broken.bin','-reference.bin')):Buffer.from(get(name));
    if(!name.endsWith('-broken.bin'))replacement[0]^=1;
    assert.throws(()=>verifyCharacterRootGuardEvidence(n=>n===name?replacement:get(n),selector));
  }
});
test('root-uniform full-RHI evidence retains exact images AND its failed performance gate',async()=>{
  const g=loadRocketEvidence(new URL('../docs/evidence/character-root-rhi-20261111/',import.meta.url),[]);
  assert.equal(g.manifest.sha256,'cded1720440c9cc8e178535abcdf571173d338a7b15bbd0931284ff0162a431f');
  const refs=g.archive.cases.rhi.files,get=n=>{assert.ok(refs[n],n);return g.blob(refs[n]);};
  const result=await verifyLocalShadowRhi(get);assert.deepEqual(result,g.manifest.result);
  assert.equal(result.rootUniform,true);assert.equal(result.imagesExact,true);assert.equal(result.resourcesReleased,117);
  assert.equal(result.performanceAccepted,false);
  assert.deepEqual(result.states.filter(s=>s.p95Ratio>1.05).map(s=>[s.mode,s.pose]),[[2,0],[2,1],[2.5,0]]);
});
