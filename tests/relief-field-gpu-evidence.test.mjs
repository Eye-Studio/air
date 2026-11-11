import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyReliefFieldGpu} from '../tools/relief-field-gpu-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]),h=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.field.files[n]),old=n=>h.blob(h.archive.cases.composed.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),uniform:parent('query-uniforms-sun-0-horizon.bin'),originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('actual GPU whole-field bounds preserve distinct unknown/opaque/full policies and all original scalar records',()=>{
  assert.equal(e.manifest.sha256,'46b87268a9051763849a673dd09b4d52bfcd753d23ceaf5589d0618b33d3e53b');
  assert.deepEqual(verifyReliefFieldGpu(read,options),{contexts:2461,opaque:821,polynomial:1094,unknown:546,enclosedFields:9575,enclosedComponents:64285,changedScalarRecords:0,positive:9560,negative:15,packetBytes:21492688});
});
test('muting either active term changes the final field, not just a component label',()=>{
  const rows=JSON.parse(read('probe/contexts.json')),original=read('probe/actual.bin');
  for(const name of ['actor-blend','camera-correction']){
    const i=rows.findIndex(c=>c.name===name);assert.ok(i>=0);const data=Buffer.from(original);
    for(let k=0;k<5;k++){
      const at=i*240+80+k*32;data.writeFloatLE(Math.fround(data.readFloatLE(at+8)-data.readFloatLE(at+4)),at);
    }
    assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/actual.bin'?data:read(n),options),/Final field must distinguish muted active term/);
  }
});
test('narrowed field bounds and fabricated opaque policies reject without hiding component loss',()=>{
  const original=read('probe/actual.bin'),i=JSON.parse(read('probe/contexts.json')).findIndex((c,i)=>original.readUInt32LE(i*240+64)===2);assert.ok(i>=0);
  const narrow=Buffer.from(original),value=original.readFloatLE(i*240+80);narrow.writeFloatLE(value+1,i*240);narrow.writeFloatLE(value+1,i*240+4);
  assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/actual.bin'?narrow:read(n),options));
  const opaque=Buffer.from(original);opaque.writeUInt32LE(1,i*240+64);
  assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/actual.bin'?opaque:read(n),options));
});
test('changed UBO/sidecar/source/input and missing resource release cannot reuse the recording',()=>{
  const uniform=Buffer.from(read('probe/uniform.bin'));uniform[0]^=1;assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/uniform.bin'?uniform:read(n),options));
  const field=Buffer.from(options.field);field[0]^=1;assert.throws(()=>verifyReliefFieldGpu(read,{...options,field}));
  const input=Buffer.from(read('probe/input.bin'));input[0]^=1;assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/input.bin'?input:read(n),options));
  const shader=read('probe/shader.wgsl').toString().replace('return airIvAdd(reference,vec2f(-reserve.y,reserve.y));','return reference;');
  assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyReliefFieldGpu(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
