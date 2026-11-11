import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

test('local emitter compile archive preserves setup failure and all serial pipeline costs',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-compile-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0');
  for(const record of Object.values(e.archive.cases))for(const ref of [...Object.values(record.files),...Object.values(record.sources)])e.blob(ref);
  const get=(name,path)=>e.blob(e.archive.cases[name].files[path]),json=(name,path)=>JSON.parse(get(name,path));
  assert.equal(json('setup-failed','owner.json').code,1);
  assert.equal(json('setup-failed','probe/report.json').passed,false);
  assert.deepEqual(json('setup-failed','probe/report.json').records,[]);
  const r=json('serial-compile','probe/report.json');assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);
  assert.equal(json('serial-compile','owner.json').code,0);
  assert.equal(json('serial-compile','owner.json').deadlineExpired,false);
  assert.deepEqual(r.enabledLimits,{maxStorageBuffersPerShaderStage:8,maxStorageTexturesPerShaderStage:8});
  assert.equal(r.records.length,4);
  assert.equal(r.records[0].sha256,'8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42');
  for(const row of r.records){
    const source=get('serial-compile','probe/'+row.label+'.wgsl');
    assert.equal(sha(source),row.sha256);assert.equal(source.length,row.bytes);
    assert.ok(Number.isFinite(row.moduleMs)&&row.moduleMs>0);assert.ok(Number.isFinite(row.pipelineMs)&&row.pipelineMs>0);
    assert.ok(json('serial-compile','probe/'+row.label+'-diagnostics.json').every(m=>m.type!=='error'));
  }
  assert.equal(r.canonicalMs,r.records[0].moduleMs+r.records[0].pipelineMs);
  assert.equal(r.candidateTotalMs,r.records.slice(1).reduce((sum,row)=>sum+row.moduleMs+row.pipelineMs,0));
  assert.ok(r.candidateTotalMs<r.canonicalMs);
  assert.match(r.scope,/not shader execution/);
});
