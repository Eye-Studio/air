import test from 'node:test';
import assert from 'node:assert/strict';
import {loadAuthenticatedCapture} from './helpers/authenticated-capture.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {summarizePrimaryRootAudit} from '../tools/primary-root-audit-evidence.mjs';
const audit=loadAuthenticatedCapture('docs/evidence/rocket-primary-root-audit-20261111');
const pair=loadAuthenticatedCapture('docs/evidence/rocket-primary-parent-paired-20261111');
const {file,json}=audit;
function arrays(){
  const floats=name=>{const b=file('reference','probe/'+name+'.bin');return new Float32Array(b.buffer,b.byteOffset,b.length/4);};
  return{rays:floats('rays'),baseline:floats('baseline'),candidate:floats('candidate'),reference:floats('reference32768'),count:10240};
}
test('larger-budget scalar control diagnoses516 old misses; candidate still misses4, so no physical acceptance',()=>{
  const r=summarizePrimaryRootAudit(arrays());assert.deepEqual(r,json('reference','derived.json'));
  assert.equal(r.baselineFalseMisses,516);assert.equal(r.candidateFalseMisses,4);assert.equal(r.candidateFalseHits,0);
  assert.equal(r.referenceLimits,0);assert.equal(r.baselinePrefixDifferences,0);assert.equal(r.candidateFieldBandFailures,0);
  assert.equal(r.passed,false);
});
test('audit uses exact saved root/height/camera functions, with only counted loops and QA ceiling extension',async()=>{
  const h=await loadRayTransport('glass'),range=h.window.EngineWgslModuleSelector.functionRange;
  const records=json('reference','probe/metadata.json').sourceRecords;
  const original=records.map(r=>pair.file('paired','probe/primary-paired-module-'+r.sha256+'.wgsl').toString());
  for(const [index,parent]of [[1,0],[2,1],[3,0]]){
    const source=file('reference','probe/program-'+index+'.wgsl').toString();
    const root=range(source,'intersectGlobalReliefDistance').text.replace('\n    auditRootIterations += 1.0;','')
      .replace('  let stepLimit = 32768;','  let stepLimit = 1024;');
    assert.equal(root,range(original[parent],'intersectGlobalReliefDistance').text);
    for(const fn of ['globalReliefField','globalReliefNormal','globalReliefTraceSample'])assert.equal(range(source,fn).text,range(original[parent],fn).text);
  }
  const producer=file('reference','probe/program-0.wgsl').toString();
  for(const fn of ['proCameraRay','proScreenUv'])assert.equal(range(producer,fn).text,range(original[0],fn).text);
  assert.ok(file('reference','probe/relief.bin').equals(pair.file('paired','probe/global-relief.bin')));
  assert.equal(json('reference','owner.json').passed,true);assert.deepEqual(json('reference','probe/report.json').errors,[]);
});
test('poison, wrong dimensions or fabricated surface residual cannot qualify',()=>{
  const bad=arrays();bad.candidate=bad.candidate.slice();bad.candidate[1]=NaN;assert.throws(()=>summarizePrimaryRootAudit(bad));
  assert.throws(()=>summarizePrimaryRootAudit({...arrays(),count:1}));
  const residual=arrays();residual.candidate=residual.candidate.slice();const index=residual.candidate.findIndex((v,i)=>i%8===0&&v>0);
  residual.candidate[index+1]=100;assert.ok(summarizePrimaryRootAudit(residual).candidateFieldBandFailures>0);
});
