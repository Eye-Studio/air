import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefBoundsOnly} from '../tools/relief-bounds-only-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-bounds-only-20261112/',import.meta.url),[]),f=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.bounds.files[n]),ref=n=>f.blob(f.archive.cases.field.files['probe/'+n]);
const options={referenceInput:ref('input.bin'),referenceActual:ref('actual.bin'),canonicalSource:p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('bounds-only changed shader preserves every bound and policy without claiming compilation acceptance',()=>{
  assert.equal(e.manifest.sha256,'34d6c9307b1cd7e8f35fb0250ba1ee531aeff207ecbd8d5b3c024f0d5e1dc746');
  assert.deepEqual(verifyReliefBoundsOnly(read,options),{exactContexts:2461,resourcesDestroyed:6,prepareMs:48332.6965});
});
test('changed bounds, source, reference and cleanup claims cannot masquerade as exact agreement',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual[0]^=1;
  assert.throws(()=>verifyReliefBoundsOnly(n=>n==='probe/actual.bin'?actual:read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('c.bases,512u','c.bases,1u');
  assert.throws(()=>verifyReliefBoundsOnly(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
  const referenceActual=Buffer.from(options.referenceActual);referenceActual[0]^=1;assert.throws(()=>verifyReliefBoundsOnly(read,{...options,referenceActual}));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyReliefBoundsOnly(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
