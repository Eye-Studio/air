import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';

test('retained absent-emitter modules reconstruct exactly and remain isolated compile observations',()=>{
  const evidence=loadRocketEvidence(new URL('../docs/evidence/local-emitter-absence-20261112/',import.meta.url),[]);
  assert.equal(evidence.manifest.sha256,'236958846d39a113073348518944245ca50c8b4b58355ae20020ba192f185361');
  const files=evidence.archive.cases.absence.files;
  const read=n=>evidence.blob(files[n]);
  const json=n=>JSON.parse(read(n));
  const context={window:{}};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  const inventory=json('audit/report.json'),report=json('compile/probe/report.json');
  assert.equal(inventory.records.length,8);assert.equal(report.records.length,3);
  const owner=json('compile/owner.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  for(const row of inventory.records){
    const original=read('audit/'+row.name+'-original.wgsl').toString();
    const candidate=read('audit/'+row.name+'-absent.wgsl').toString();
    assert.equal(candidate,buildLocalEmitterAbsenceSource(original,selector,
      {entryPoint:row.kind+'Main',headlamp:false,lineLights:false}));
    assert.equal(row.nagaPassed,true);assert.equal(json('audit/'+row.name+'-naga.json').status,0);
  }
  for(const row of report.records){
    const source=inventory.records.find(r=>r.kind===row.kind&&!r.wet);
    assert.equal(row.sha256,source.absentSha256);
    assert.ok(read('compile/probe/'+row.kind+'.wgsl').equals(read('audit/'+source.name+'-absent.wgsl')));
    assert.deepEqual(row,json('compile/probe/'+row.kind+'-timing.json'));
    assert.ok(row.pipelineMs>0&&row.moduleMs>=0);
    assert.deepEqual(json('compile/probe/'+row.kind+'-diagnostics.json'),[]);
  }
  assert.deepEqual(report.errors,[]);assert.equal(report.defaultActivated,false);
  assert.match(evidence.manifest.scope,/no output, runtime activation/);
});
