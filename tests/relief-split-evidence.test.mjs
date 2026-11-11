import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefSplit} from '../tools/relief-split-evidence.mjs';
import {decodeReliefSplitTimestamps} from '../tools/relief-split-profile.mjs';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-split-20261112/',import.meta.url),[]),f=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.split.files[n]),ref=n=>f.blob(f.archive.cases.field.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),uniform:ref('uniform.bin'),originalContexts:ref('contexts.json'),reference:ref('actual.bin'),canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('four actual pipelines/five dispatches retain all field bytes and phase states in five batches',()=>{
  assert.equal(e.manifest.sha256,'bc48fb1f55fa77387cbd0971f91bfdbb1b3484e51704c9ad29c535ec7b6e2e4d');
  assert.deepEqual(verifyReliefSplit(read,options),e.manifest.result);
  assert.equal(e.manifest.result.timestampProfile,true);assert.deepEqual(e.manifest.result.missingCamera,{suppressed:1094,opaque:821,unknown:546});
});
test('missing-camera negative must clear every unavailable channel and retain an honest stage state',()=>{
  const negative=Buffer.from(read('probe/missing-camera.bin')),i=Array.from({length:2461},(_,i)=>i).find(i=>options.reference.readUInt32LE(i*240+64)===2);
  assert.ok(i>=0);negative.writeFloatLE(0,i*96);negative.writeFloatLE(0,i*96+4);
  assert.throws(()=>verifyReliefSplit(n=>n==='probe/missing-camera.bin'?negative:read(n),options));
  const wrongState=Buffer.from(read('probe/missing-camera.bin'));wrongState.writeUInt32LE(31,i*96+84);
  assert.throws(()=>verifyReliefSplit(n=>n==='probe/missing-camera.bin'?wrongState:read(n),options));
});
test('timestamps reject backwards inter-stage order and reused earlier batch data',()=>{
  const bytes=Buffer.alloc(80);for(let i=0;i<10;i++)bytes.writeBigUInt64LE(BigInt(i*100),i*8);assert.equal(decodeReliefSplitTimestamps(bytes).total,.0009);
  bytes.writeBigUInt64LE(50n,16);bytes.writeBigUInt64LE(150n,24);
  assert.throws(()=>decodeReliefSplitTimestamps(bytes),/Inter-stage/);
  assert.throws(()=>verifyReliefSplit(n=>n==='probe/timestamps-1.bin'?read('probe/timestamps-0.bin'):read(n),options));
});
test('changed work/source/field/resource claims cannot reuse split acceptance',()=>{
  const work=Buffer.from(read('probe/work-0.bin'));work[0]^=1;
  assert.throws(()=>verifyReliefSplit(n=>n==='probe/work-0.bin'?work:read(n),options));
  const field=Buffer.from(options.field);field[0]^=1;assert.throws(()=>verifyReliefSplit(read,{...options,field}));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyReliefSplit(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
test('stage selection does not pull the monolithic field function into a split pipeline',()=>{
  const sources=reliefSplitSources(options.canonicalSource,options.selectorSource);assert.deepEqual(Object.keys(sources),['radial','point','parent','compose']);
  for(const s of Object.values(sources))assert.doesNotMatch(s,/\bfn airReliefFieldBounds\(/);
  assert.match(sources.point,/splitRole.value.x/);assert.equal((sources.point.match(/let coordinate=airPointCoordinateBounds\(/g)||[]).length,1);
});
