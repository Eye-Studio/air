import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefFieldGpu} from '../tools/relief-field-gpu-evidence.mjs';
import {verifyReliefSplit} from '../tools/relief-split-evidence.mjs';
import {verifyCanonicalRayDiagnostic} from '../tools/relief-canonical-rays-evidence.mjs';
const load=n=>loadRocketEvidence(new URL('../docs/evidence/'+n+'/',import.meta.url),[]);
const field=load('relief-portable-full-mix-20261112'),rays=load('relief-portable-rays-20261112'),parent=load('atmosphere-query-samples-complete-20261111'),old=load('composed-relief-controls-20261111'),exact=load('relief-field-gpu-20261112');
const ref=n=>field.blob(field.archive.cases.field.files['probe/'+n]);
const read=n=>field.blob(field.archive.cases.field.files[n]),ray=n=>rays.blob(rays.archive.cases.split.files[n]);
const p=n=>parent.blob(parent.archive.cases.attribution.files['probe/'+n]);
const shared={field:p('global-relief.bin'),uniform:ref('uniform.bin'),originalContexts:old.blob(old.archive.cases.composed.files['probe/contexts.json']),canonicalSource:p('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),canonicalGraph:true,portableAngles:true};
test('portable full mix preserves all sampled scalar records without opaque policy',()=>{
  const options={...shared,envelopeCover:true,historicalActual:old.blob(old.archive.cases.composed.files['probe/actual.bin']),referenceBounds:exact.blob(exact.archive.cases.field.files['probe/actual.bin']),referenceArchiveSha256:exact.manifest.sha256};
  assert.deepEqual(verifyReliefFieldGpu(read,options),field.manifest.result);
  assert.throws(()=>verifyReliefFieldGpu(read,{...options,portableAngles:false}));
});
test('actual portable ray result still has zero complete clearance and shifts root failure to parent',()=>{
  const fixed=verifyReliefSplit(ray,{...shared,reference:ref('actual.bin'),canonicalRayDiagnostic:true});
  assert.equal(fixed.missingCamera.suppressed,1611);
  const result=verifyCanonicalRayDiagnostic(ray,{rawRays:p('query-samples-sun-0-horizon.bin'),bases:JSON.parse(ref('bases.json')),portableAngles:true});
  assert.deepEqual(result,rays.manifest.result.rayDiagnostic);assert.equal(result.clear,0);assert.equal(result.unknown,273);
  const work=ray('probe/adaptive-work-0.bin');for(let at=0;at<work.length;at+=96)assert.deepEqual([64,80,84,88,92].map(k=>work.readUInt32LE(at+k)),[0,4,23,0,0]);
});
