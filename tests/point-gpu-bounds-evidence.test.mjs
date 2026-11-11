import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointGpuBounds} from '../tools/point-gpu-bounds-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/point-gpu-bounds-20261112/',import.meta.url),[]);
const h=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.bounds.files[n]);
const options={originalContexts:h.blob(h.archive.cases.point.files['probe/contexts.json']),historicalActual:h.blob(h.archive.cases.point.files['probe/actual.bin']),
  canonicalSource:p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('actual GPU-generated bounds enclose 10925 coordinate samples while the behind-body domain stays unknown',()=>{
  assert.equal(e.manifest.sha256,'e6d27cde9bb4d8bc1675ceaecdb9c0340da8700dad9153d54d03d334028ce634');
  assert.deepEqual(verifyPointGpuBounds(read,options),{contexts:2186,bounded:2185,unknown:1,enclosed:10925,maxWidth:46.794677734375});
  assert.deepEqual(e.manifest.result,JSON.parse(read('probe/report.json')).result);
});

test('narrowed bounds, changed scalar records and all-unknown substitution reject independently',()=>{
  const actual=read('probe/actual.bin'),narrow=Buffer.from(actual),sample=actual.readFloatLE(16);
  narrow.writeFloatLE(sample+1,0);narrow.writeFloatLE(sample+1,4);
  assert.throws(()=>verifyPointGpuBounds(n=>n==='probe/actual.bin'?narrow:read(n),options));
  const scalar=Buffer.from(actual);scalar.writeFloatLE(sample+.00001,16);
  assert.throws(()=>verifyPointGpuBounds(n=>n==='probe/actual.bin'?scalar:read(n),options));
  const unknown=Buffer.from(actual);for(let at=0;at<unknown.length;at+=96)[1,-1,1,-1].forEach((v,k)=>unknown.writeFloatLE(v,at+k*4));
  assert.throws(()=>verifyPointGpuBounds(n=>n==='probe/actual.bin'?unknown:read(n),options));
});

test('changed source, frame/ray/time bytes and original capture identity cannot reuse the GPU receipt',()=>{
  const shader=read('probe/shader.wgsl').toString().replace('return airIvAdd(raw,vec2f(-reserve.y,reserve.y));','return raw;');
  assert.throws(()=>verifyPointGpuBounds(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
  const input=Buffer.from(read('probe/input.bin'));input[0]^=1;
  assert.throws(()=>verifyPointGpuBounds(n=>n==='probe/input.bin'?input:read(n),options));
  const originalContexts=Buffer.from(options.originalContexts);originalContexts[0]^=1;
  assert.throws(()=>verifyPointGpuBounds(read,{...options,originalContexts}));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyPointGpuBounds(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
