import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyPointSupportBoundary} from '../tools/point-support-boundary-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/point-support-boundary-20261112/',import.meta.url),[]);
const parent=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.boundary.files[n]),source=n=>parent.blob(parent.archive.cases.attribution.files['probe/'+n]);
const options={field:source('global-relief.bin'),canonicalSource:source('budget-candidate-atmosphere.wgsl').toString(),
  selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};

test('actual canonical GPU sampler distinguishes exterior zero, nonzero edge heights and negative control grid',()=>{
  assert.equal(e.manifest.sha256,'d69cf5e98b1d05ab8e0a53590f396946f52c96a49ec180f89e0f8461f2f10e9b');
  assert.equal(parent.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
  assert.deepEqual(verifyPointSupportBoundary(read,options),e.manifest.result);
  assert.deepEqual(JSON.parse(read('probe/report.json')).counts,{samples:975,contexts:39,outside:435,inside:540,edge:270,negative:180});
});

test('sample corruption, changed atlas and modified sampler entrypoint cannot reuse the recording',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.writeFloatLE(NaN,8);
  assert.throws(()=>verifyPointSupportBoundary(n=>n==='probe/actual.bin'?actual:read(n),options));
  const field=Buffer.from(options.field);field[0]^=1;
  assert.throws(()=>verifyPointSupportBoundary(read,{...options,field}));
  const shader=read('probe/shader.wgsl').toString().replace('pointHeightSample(c.offset.x,c.frame,c.coordinate.xy)','vec2f(0.0)');
  assert.throws(()=>verifyPointSupportBoundary(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),options));
});

test('matching coordinate outputs with allzero heights/weights cannot hide behind conservative boundary unions',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));
  for(let at=0;at<actual.length;at+=16){actual.writeFloatLE(0,at+8);actual.writeFloatLE(0,at+12);}
  assert.throws(()=>verifyPointSupportBoundary(n=>n==='probe/actual.bin'?actual:read(n),options));
  const contexts=JSON.parse(read('probe/contexts.json'));contexts[0].valueBound.height.max=1e9;
  assert.throws(()=>verifyPointSupportBoundary(n=>n==='probe/contexts.json'?Buffer.from(JSON.stringify(contexts)):read(n),options));
});

test('zeroed transition weights cannot masquerade as valid boundaries while preserving plateau weights',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));let changed=0,plateau=0;
  for(let at=0;at<actual.length;at+=16){
    const w=actual.readFloatLE(at+12);
    if(w>0&&w<1){actual.writeFloatLE(0,at+12);changed++;}
    if(w===1)plateau++;
  }
  assert.equal(changed,176);assert.ok(plateau>=75);
  assert.throws(()=>verifyPointSupportBoundary(n=>n==='probe/actual.bin'?actual:read(n),options),/Positive transition weight witness/);
});
