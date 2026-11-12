import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyParentLongitudeScalar as verify} from '../tools/parent-longitude-scalar-evidence.mjs';
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const e=loadRocketEvidence(new URL('../docs/evidence/parent-longitude-scalar-cas-20261112/',import.meta.url),[
  ['../atmosphere-query-samples-complete-20261111/capture.json.gz','a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e']]);
const read=name=>e.blob(e.archive.cases.scalar.files[name]);
const options={upstream,selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
test('actual RTX changed scalar field and parent angle controls satisfy declared operation bounds',()=>{
  assert.equal(e.manifest.sha256,'5ef07306dc7f4fc201af728509fc00ed485f4ea9602f419975acd28b2c91c90e');
  assert.deepEqual(verify(read,options),{samples:12305,bounded:9575,unknown:2730,angleControls:48});
});
test('changed field, angle, source, policy and cleanup evidence are rejected',()=>{
  const scalar=Buffer.from(read('probe/scalar.bin'));
  const contexts=JSON.parse(read('probe/contexts.json')),cases=JSON.parse(read('probe/cases.json'));
  const index=cases.findIndex(c=>contexts[c.context].bound.status==='bounded');assert.ok(index>=0);
  scalar.writeFloatLE(1e15,index*16);
  assert.throws(()=>verify(n=>n==='probe/scalar.bin'?scalar:read(n),options));
  const zero=Buffer.alloc(scalar.length);
  for(let i=12;i<zero.length;i+=16)zero.writeFloatLE(1,i);
  assert.throws(()=>verify(n=>n==='probe/scalar.bin'?zero:read(n),options));
  const lane=Buffer.from(read('probe/scalar.bin'));lane.writeFloatLE(1,4);
  assert.throws(()=>verify(n=>n==='probe/scalar.bin'?lane:read(n),options));
  const angles=Buffer.from(read('probe/angles.bin'));angles.writeFloatLE(1e15,0);
  assert.throws(()=>verify(n=>n==='probe/angles.bin'?angles:read(n),options));
  for(const [name,value]of [
    ['probe/scalar.wgsl',Buffer.from(read('probe/scalar.wgsl').toString().replace('globalReliefField(pos)','0.0'))],
    ['probe/options.json',Buffer.from(JSON.stringify({...JSON.parse(read('probe/options.json')),finiteParentLongitude:false}))],
    ['probe/report.json',Buffer.from(JSON.stringify({...JSON.parse(read('probe/report.json')),resourcesDestroyed:0}))],
  ])assert.throws(()=>verify(n=>n===name?value:read(n),options));
});
