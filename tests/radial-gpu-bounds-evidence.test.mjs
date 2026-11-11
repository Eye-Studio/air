import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyRadialGpuBounds} from '../tools/radial-gpu-bounds-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/radial-gpu-bounds-20261112/',import.meta.url),[]),h=loadRocketEvidence(new URL('../docs/evidence/radial-altitude-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.radial.files[n]),old=n=>h.blob(h.archive.cases.altitude.files['probe/'+n]);
const options={originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),cohorts:Object.fromEntries(['real','toy','invalid'].map(n=>[n,old('uniforms-'+n+'.bin')])),
  canonicalSource:p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('GPU rational altitude envelopes contain all finite canonical samples and reject zero normalization',()=>{
  assert.equal(e.manifest.sha256,'eca7c185b6492fb232644effe3c8b5224f75bb56e2b3d3a8574dea80c6843326');
  assert.deepEqual(verifyRadialGpuBounds(read,options),{contexts:2462,bounded:2461,unknown:1,enclosed:12305,negative:5,positive:12300,changedFiniteScalarRecords:0});
});
test('narrowed altitude bounds, changed finite scalar values and allUNKNOWN replacement reject',()=>{
  const original=read('probe/actual.bin'),narrow=Buffer.from(original),sample=original.readFloatLE(16);
  narrow.writeFloatLE(sample+1,0);narrow.writeFloatLE(sample+1,4);
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/actual.bin'?narrow:read(n),options));
  const scalar=Buffer.from(original);scalar.writeFloatLE(NaN,16);
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/actual.bin'?scalar:read(n),options));
  const unknown=Buffer.from(original);for(let at=0;at<unknown.length;at+=96){unknown.writeFloatLE(1,at);unknown.writeFloatLE(-1,at+4);}
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/actual.bin'?unknown:read(n),options));
});
test('changed UBO, shader, ray input, captured contexts and cleanup claims reject independently',()=>{
  const uniform=Buffer.from(read('probe/uniforms-real.bin'));uniform[0]^=1;
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/uniforms-real.bin'?uniform:read(n),options));
  const source=read('probe/shader.wgsl').toString().replace('airIvPoint(0.00000762939453125)','airIvPoint(0.0)');
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/shader.wgsl'?Buffer.from(source):read(n),options));
  const input=Buffer.from(read('probe/input.bin'));input[0]^=1;
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/input.bin'?input:read(n),options));
  const contexts=Buffer.from(options.originalContexts);contexts[0]^=1;
  assert.throws(()=>verifyRadialGpuBounds(read,{...options,originalContexts:contexts}));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyRadialGpuBounds(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
