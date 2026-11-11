import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointZeroAngle} from '../tools/point-zero-angle-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/point-zero-angle-20261112/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const h=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.angle.files[n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),uniforms:parent('query-uniforms-sun-0-horizon.bin'),records:parent('query-samples-sun-0-horizon.bin'),
  canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),
  historicalActual:h.blob(h.archive.cases.composed.files['probe/actual.bin'])};

test('actual RTX finite-angle graph retains all 12305 original full-field samples and admits boundary controls',()=>{
  assert.equal(e.manifest.sha256,'c65fe9130fd7a2ba682760a07f7fe3561ed2efc1852fe30111d45d19d3e30512');
  assert.deepEqual(verifyPointZeroAngle(read,options),{fieldSamples:12305,bounded:8055,unknown:4250,changedComponents:0,maxFieldDelta:0,maxComponentDelta:0,angleControls:43,linearControls:23});
  assert.deepEqual(e.manifest.result,JSON.parse(read('probe/report.json')).result);
  const failed=JSON.parse(read('failed/probe/report.json'));
  assert.equal(failed.passed,false);assert.equal(failed.resourcesDestroyed,7);
});

test('zeroed angle outputs, altered full fields, source changes and changed GPU input reject',()=>{
  for(const name of ['angle','candidate','original']){
    const b=Buffer.from(read('probe/'+name+'.bin'));b.fill(0);
    assert.throws(()=>verifyPointZeroAngle(n=>n==='probe/'+name+'.bin'?b:read(n),options));
  }
  const shader=read('probe/candidate-probe.wgsl').toString().replace('return y / x;','return 0.0;');
  assert.throws(()=>verifyPointZeroAngle(n=>n==='probe/candidate-probe.wgsl'?Buffer.from(shader):read(n),options));
  const field=Buffer.from(options.field);field[0]^=1;assert.throws(()=>verifyPointZeroAngle(read,{...options,field}));
  const input=Buffer.from(read('probe/angle-input.bin'));input[0]^=1;
  assert.throws(()=>verifyPointZeroAngle(n=>n==='probe/angle-input.bin'?input:read(n),options));
});

test('claimed widened intervals and missing resource release cannot relabel the same GPU recording',()=>{
  const contexts=JSON.parse(read('probe/contexts.json'));contexts[0].bound={status:'unknown',reason:'mutated'};
  assert.throws(()=>verifyPointZeroAngle(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyPointZeroAngle(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
