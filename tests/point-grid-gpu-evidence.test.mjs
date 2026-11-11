import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointGridGpu} from '../tools/point-grid-gpu-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/point-grid-gpu-20261112/',import.meta.url),[]),h=loadRocketEvidence(new URL('../docs/evidence/point-grid-values-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.grid.files[n]),old=n=>h.blob(h.archive.cases.values.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('actual GPU height/weight bounds enclose 16395 scalar samples with transition and outside-zero controls',()=>{
  assert.equal(e.manifest.sha256,'749e985075e2ad32b00056af8d958e1a5032800358301d1be7c03f111bcf6337');
  assert.deepEqual(verifyPointGridGpu(read,options),{contexts:3280,bounded:3279,unknown:1,enclosed:16395,transition:5,outside:6006,crossing:5,packetBytes:3520448});
});
test('zeroed transition bounds and discarded outside-zero branches cannot pass enclosure checks',()=>{
  const rows=JSON.parse(read('probe/contexts.json')),actual=read('probe/actual.bin'),transition=rows.findIndex(c=>c.name==='transition-control');
  assert.ok(transition>=0);const weight=Buffer.from(actual);weight.writeFloatLE(0,transition*112+8);weight.writeFloatLE(0,transition*112+12);
  assert.throws(()=>verifyPointGridGpu(n=>n==='probe/actual.bin'?weight:read(n),options));
  const row=rows.findIndex((c,i)=>actual.readFloatLE(i*112)<=0&&actual.readFloatLE(i*112+4)>1&&[0,1,2,3,4].some(k=>actual.readFloatLE(i*112+32+k*16+8)===0));
  assert.ok(row>=0);const outside=Buffer.from(actual);outside.writeFloatLE(1,row*112);
  assert.throws(()=>verifyPointGridGpu(n=>n==='probe/actual.bin'?outside:read(n),options));
});
test('changed actual scalar samples, hierarchy/field identity, shader and input reject',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(NaN,32);
  assert.throws(()=>verifyPointGridGpu(n=>n==='probe/actual.bin'?actual:read(n),options));
  const field=Buffer.from(options.field);field[0]^=1;assert.throws(()=>verifyPointGridGpu(read,{...options,field}));
  const input=Buffer.from(read('probe/input.bin'));input[0]^=1;assert.throws(()=>verifyPointGridGpu(n=>n==='probe/input.bin'?input:read(n),options));
  const source=read('probe/shader.wgsl').toString().replace('height=airIvHull(height,vec2f(0.0));','height=height;');
  assert.throws(()=>verifyPointGridGpu(n=>n==='probe/shader.wgsl'?Buffer.from(source):read(n),options));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyPointGridGpu(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
