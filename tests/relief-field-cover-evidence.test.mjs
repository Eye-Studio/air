import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefFieldGpu as verify} from '../tools/relief-field-gpu-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-field-cover-20261112/',import.meta.url),[]);
const reference=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]);
const h=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.field.files[n]);
const old=n=>h.blob(h.archive.cases.composed.files['probe/'+n]);
const parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),uniform:parent('query-uniforms-sun-0-horizon.bin'),
  originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),
  canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),
  selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),
  envelopeCover:true,referenceBounds:reference.blob(reference.archive.cases.field.files['probe/actual.bin']),referenceArchiveSha256:reference.manifest.sha256};
const report=()=>JSON.parse(read('probe/report.json'));
const withReport=r=>n=>n==='probe/report.json'?Buffer.from(JSON.stringify(r)):read(n);

test('actual cover field preserves all historical scalar records and recomputes coverage/raw timing',()=>{
  assert.equal(e.manifest.mode,'cover-field-diagnostic');
  const actual=verify(read,options);assert.deepEqual(actual,e.manifest.result);
  assert.equal(actual.result.changedScalarRecords,0);assert.equal(actual.result.enclosedFields,9575);
  assert.equal(actual.result.enclosedComponents,64285);
  assert.deepEqual(actual.coverage.candidate,{positive:1639,negative:3,straddling:273,unknown:546});
  assert.deepEqual(actual.coverage.reference,{positive:1912,negative:3,straddling:0,unknown:546});
  assert.equal(actual.timing.ms,7.274496);
});

test('default remains old result while explicit flag/resource/source drift rejects',()=>{
  const {envelopeCover,referenceBounds,referenceArchiveSha256,...legacy}=options;
  const legacyRead=n=>reference.blob(reference.archive.cases.field.files[n]);
  const result=verify(legacyRead,legacy);assert.equal(result.contexts,2461);assert.equal(result.result,undefined);
  assert.throws(()=>verify(read,legacy));
  for(const mutate of [r=>r.envelopeCover=false,r=>r.resourcesDestroyed=6,r=>r.result.changedScalarRecords=1]){
    const r=report();mutate(r);assert.throws(()=>verify(withReport(r),options));
  }
  const shader=Buffer.from(read('probe/shader.wgsl'));shader[0]^=1;
  assert.throws(()=>verify(n=>n==='probe/shader.wgsl'?shader:read(n),options));
  assert.throws(()=>verify(read,{...options,envelopeCover:1}),/boolean/);
});

test('coverage claims and changed reference bounds/archive cannot relabel straddles clear',()=>{
  const r=report();r.coverage.candidate.positive++;r.coverage.candidate.straddling--;
  assert.throws(()=>verify(withReport(r),options));
  const bounds=Buffer.from(options.referenceBounds);bounds.writeFloatLE(NaN,0);
  assert.throws(()=>verify(read,{...options,referenceBounds:bounds}));
  assert.throws(()=>verify(read,{...options,referenceArchiveSha256:'0'.repeat(64)}));
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeUInt32LE(0,64);
  assert.throws(()=>verify(n=>n==='probe/actual.bin'?actual:read(n),options));
});

test('raw timing length/zero start/reversal and report-only timing changes reject',()=>{
  const original=read('probe/timestamps.bin');
  for(const mode of ['short','zero','reverse']){
    let bytes=Buffer.from(original);
    if(mode==='short')bytes=bytes.subarray(0,8);
    if(mode==='zero')bytes.writeBigUInt64LE(0n,0);
    if(mode==='reverse')bytes.writeBigUInt64LE(bytes.readBigUInt64LE(0)-1n,8);
    assert.throws(()=>verify(n=>n==='probe/timestamps.bin'?bytes:read(n),options));
  }
  const r=report();r.gpuTiming.ms=0;assert.throws(()=>verify(withReport(r),options));
});
