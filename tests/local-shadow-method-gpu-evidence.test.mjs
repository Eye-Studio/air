import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalEmitterOutputs} from '../tools/local-emitter-output-evidence.mjs';
import {ANALYTIC_REFERENCE_CASES} from '../tools/helpers/archived-local-emitter-reference.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('analytic combined GPU execution authenticates archived reference and exact candidate outputs',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-method-analytic-20261111/',import.meta.url),[
    ['../local-emitter-compile-20261111/capture.json.gz','b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0'],
    ['../local-emitter-execution-20261111/capture.json.gz','f312ec6544eb02944db3b914a84825f49d83c8315b183ac78c0ee4be41c5a680'],
  ]);
  assert.equal(e.manifest.sha256,'9e3826abc0be5c49d0ec2cc884b6e0a3d11ad3d0f32f9209fcafb1bc7740fc09');
  const c=e.archive.cases.analytic;
  for(const ref of [...Object.values(c.files),...Object.values(c.sources)])e.blob(ref);
  const read=name=>e.blob(c.files['probe/'+name]),json=name=>JSON.parse(read(name));
  const owner=JSON.parse(e.blob(c.files['owner.json']));assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const r=json('report.json');assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(r.canonicalMs,undefined);
  assert.equal(r.records.length,1);assert.equal(r.records[0].label,'analytic-combined');
  assert.equal(r.records[0].sha256,'0b1d1136e4bc22297caf76e30333d645e0df1a6f2db76d991352d4744ccba65b');
  assert.equal(sha(read('analytic-combined.wgsl')),r.records[0].sha256);
  assert.equal(r.candidateTotalMs,r.records[0].moduleMs+r.records[0].pipelineMs);
  assert.deepEqual(r.enabledLimits,{maxStorageBuffersPerShaderStage:8,maxStorageTexturesPerShaderStage:8});
  const old=e.parents[1].cases.execution.files,oldRead=name=>e.blob(old['probe/'+name]);
  assert.ok(read('execution-seed.f32.bin').equals(oldRead('execution-seed.f32.bin')));
  for(const file of ['contracts.json','execution-spheres.bin','execution-lines.bin'])assert.ok(read(file).equals(oldRead(file)));
  assert.ok(read('reference-original.wgsl').equals(oldRead('canonical.wgsl')));
  assert.equal(r.reference.archiveSha256,e.manifest.parents[1].sha256);assert.equal(r.reference.ownerPid,16016);
  assert.deepEqual(r.execution.reference,r.reference);assert.match(r.reference.scope,/no current canonical execution/);
  const outputs={};for(const name of ANALYTIC_REFERENCE_CASES){
    assert.ok(read('execution-'+name+'-uniform.bin').equals(oldRead('execution-'+name+'-uniform.bin')));
    const canonical=read('execution-'+name+'-canonical.bin');assert.ok(canonical.equals(oldRead('execution-'+name+'-canonical.bin')));
    outputs[name]={canonical,candidate:read('execution-'+name+'-candidate.bin')};
  }
  const result=verifyLocalEmitterOutputs({manifest:json('candidate-manifest.json'),seed:read('execution-seed.f32.bin'),
    report:json('execution-report.json'),outputs,expectedNames:ANALYTIC_REFERENCE_CASES});
  assert.equal(result.positiveLightAndShadow,true);
  const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const original=read('reference-original.wgsl').toString();
  window.EngineShaderChunks={webgpuRay:{createRayShadowLocalWGSL:()=>original,createRayLineLightShadingWGSL:()=>original}};
  vm.runInNewContext(read('local-shadow-method.js').toString(),{window});
  assert.equal(read('analytic-combined.wgsl').toString(),window.EngineLocalShadowMethod.specialize(original,3,'specularMain'));
});
