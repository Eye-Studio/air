import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyParentGridGpu} from '../tools/parent-grid-gpu-evidence.mjs';
import {parentCoordinateBoundsWgsl as source} from '../shaders/webgpu/parent-coordinate-bounds.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/parent-grid-gpu-20261112/',import.meta.url),[]),h=loadRocketEvidence(new URL('../docs/evidence/parent-coordinate-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.parent.files[n]),old=n=>h.blob(h.archive.cases.parent.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const options={field:parent('global-relief.bin'),originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),cohorts:Object.fromEntries(['real','toy'].map(n=>[n,old('uniforms-'+n+'.bin')])),canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('actual GPU parent coordinates and coarse/single-fine height bounds contain retained scalar samples',()=>{
  assert.equal(e.manifest.sha256,'3375f25d439f2aaf350476fbeedd71e7f4295c55d233106b1e2fcd1f088ec46d');
  assert.deepEqual(verifyParentGridGpu(read,options),{contexts:2462,boundedCoordinates:1883,unknownCoordinates:579,boundedHeights:1883,unknownHeights:579,enclosedCoordinates:9415,enclosedHeights:9415,changedScalarCoordinates:0,packetBytes:17972240});
});
test('narrowed height/coordinate intervals and scalar corruption cannot pass the original evidence',()=>{
  const original=read('probe/actual.bin'),i=JSON.parse(read('probe/contexts.json')).findIndex((c,i)=>original.readFloatLE(i*208+32)<=original.readFloatLE(i*208+36));assert.ok(i>=0);
  const height=Buffer.from(original),v=original.readFloatLE(i*208+128);height.writeFloatLE(v+1,i*208+32);height.writeFloatLE(v+1,i*208+36);
  assert.throws(()=>verifyParentGridGpu(n=>n==='probe/actual.bin'?height:read(n),options));
  const coordinate=Buffer.from(original),x=original.readFloatLE(i*208+48);coordinate.writeFloatLE(x+1,i*208);coordinate.writeFloatLE(x+1,i*208+4);
  assert.throws(()=>verifyParentGridGpu(n=>n==='probe/actual.bin'?coordinate:read(n),options));
  const scalar=Buffer.from(original);scalar.writeFloatLE(NaN,i*208+128);
  assert.throws(()=>verifyParentGridGpu(n=>n==='probe/actual.bin'?scalar:read(n),options));
});
test('changed hierarchy/source/UBO/input and missing resource retirement reject independently',()=>{
  const field=Buffer.from(options.field);field[0]^=1;assert.throws(()=>verifyParentGridGpu(read,{...options,field}));
  const shader=read('probe/shader.wgsl').toString().replace('airIvPoint(0.0000681)','airIvPoint(0.0)');
  assert.throws(()=>verifyParentGridGpu(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
  const uniform=Buffer.from(read('probe/uniforms-real.bin'));uniform[0]^=1;
  assert.throws(()=>verifyParentGridGpu(n=>n==='probe/uniforms-real.bin'?uniform:read(n),options));
  const input=Buffer.from(read('probe/input.bin'));input[0]^=1;assert.throws(()=>verifyParentGridGpu(n=>n==='probe/input.bin'?input:read(n),options));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyParentGridGpu(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),options));
});
test('asin uses worse-of inherited enclosure width and absolute floor without mathematical clipping',()=>{
  assert.match(source,/airIvSub\(airIvPoint\(inherited.y\),airIvPoint\(inherited.x\)\)/);
  assert.match(source,/airIvPoint\(0.0000681\)/);assert.match(source,/return airIvAdd\(inherited,vec2f\(-reserve.y,reserve.y\)\)/);
  assert.match(source,/value.x < -0.99\|\|value.y>0.99/);assert.match(source,/quotient.x<0.0\|\|quotient.y>=1.0/);
  assert.doesNotMatch(source,/@group|@binding|@compute/);
});
