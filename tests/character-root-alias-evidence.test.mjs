import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
test('Dawn permits same-buffer storage/uniform views after GPU writes at native and actual browser offsets',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/character-root-alias-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'fbf95918c164b9485c9d9f89dbcd71fa7d5df36a61449a6dca411cf06e22019f');
  const files=e.archive.cases.alias.files,read=name=>{assert.ok(files[name],name);return e.blob(files[name]);};
  const owner=JSON.parse(read('owner.json')),r=JSON.parse(read('probe/report.json'));
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(r.passed,true);
  assert.equal(r.adapter.vendor,'nvidia');assert.equal(r.alignment,256);assert.equal(r.resourcesDestroyed,8);assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.cases.map(c=>[c.offset,c.generation]),[[0,0],[0,1],[525056,0],[525056,1]]);
  const patterns=[
    [0x80000000,0x3e800000,0xc1480000,7,0x40480000,0xc0f00000,0x41700000,0xffffffff],
    [0x3f800000,0x40000000,0x40400000,9,0x40800000,0x40a00000,0x40c00000,0xffffffff]];
  for(const c of r.cases){assert.equal(c.sameBufferObject,true);assert.equal(c.offset%r.alignment,0);
    assert.deepEqual(c.expected,patterns[c.generation]);assert.deepEqual(c.actual,[...patterns[c.generation],...patterns[c.generation]]);}
  for(const offset of [0,525056]){
    assert.match(read(`probe/${offset}-write.wgsl`).toString(),/var<storage, read_write> words/);
    const code=read(`probe/${offset}-read.wgsl`).toString();assert.match(code,/@group\(3\) @binding\(0\) var<uniform> bounds/);
    assert.match(code,/var<storage, read> words/);
  }
  assert.match(r.scope,/legality only, not BVH\/shadow\/frame\/performance/);
});
