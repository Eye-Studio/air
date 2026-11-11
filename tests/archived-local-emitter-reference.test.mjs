import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {archivedLocalEmitterReference,ANALYTIC_REFERENCE_CASES} from '../tools/helpers/archived-local-emitter-reference.mjs';
import {seedLocalEmitterRecords} from '../tools/helpers/local-emitter-execution.mjs';

function fixture(){
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-execution-20261111/',import.meta.url),[
    ['../local-emitter-compile-20261111/capture.json.gz','b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0'],
  ]),files=e.archive.cases.execution.files,read=name=>e.blob(files['probe/'+name]),json=name=>JSON.parse(read(name));
  const array=name=>{const b=read(name);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));};
  const manifest=json('candidate-manifest.json');
  return {read,json,manifest,seed:seedLocalEmitterRecords(manifest),spheres:array('execution-spheres.bin'),line:array('execution-lines.bin'),
    packets:{boxes:new Float32Array(24),character:new Float32Array(32),terrain:new Float32Array(32),water:new Float32Array(32),relief:new Float32Array(256)}};
}
test('archived reference authenticates exact source, resource recipe and eight analytic uniforms',()=>{
  const f=fixture(),r=archivedLocalEmitterReference();r.assertSource(f.read('canonical.wgsl'));r.assertContracts(f.json('contracts.json'));r.assertScene(f);
  assert.equal(r.identity.ownerPid,16016);assert.equal(r.caseNames.length,8);assert.deepEqual(r.caseNames,ANALYTIC_REFERENCE_CASES);
  for(const name of r.caseNames){
    const b=f.read('execution-'+name+'-uniform.bin'),u=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
    assert.ok(r.read(name,u).equals(f.read('execution-'+name+'-canonical.bin')));
  }
  assert.match(r.identity.scope,/no current canonical execution/);
});
test('changed source, layout, seed, packet bits and method cannot reuse archived results',()=>{
  const r=archivedLocalEmitterReference(),f=fixture();
  assert.throws(()=>r.assertSource(f.read('canonical.wgsl')+'\n'));
  const contracts=f.json('contracts.json');contracts.schemaVersion++;
  assert.throws(()=>r.assertContracts(contracts));
  f.seed.data[0]=0;assert.throws(()=>r.assertScene(f));
  const p=fixture();p.packets.terrain[0]=-0;assert.throws(()=>r.assertScene(p));
  const b=f.read('execution-ambient-uniform.bin'),u=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));u[14]=2.5;
  assert.throws(()=>r.read('ambient',u));assert.throws(()=>r.read('sampled',u));
});
