import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {seedLocalEmitterRecords} from '../tools/helpers/local-emitter-execution.mjs';

test('execution seeds actual384B layout with inactive, emissive, miss and unshaded controls',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-compile-20261111/',import.meta.url),[]);
  const manifest=JSON.parse(e.blob(e.archive.cases['serial-compile'].files['probe/candidate-manifest.json']));
  const {data,colorOffset,stride}=seedLocalEmitterRecords(manifest);
  assert.equal(stride,384);assert.equal(data.byteLength,64*384);assert.equal(colorOffset,368);
  assert.ok(data.every(Number.isFinite));
  const field=(record,byte)=>data[(record*stride+byte)/4];
  assert.equal(field(7,0),0);assert.equal(field(8,16),0);assert.equal(field(0,0),1);
  assert.equal(field(1,208+32+52),2);assert.equal(field(2,208+32),-1);
  assert.equal(field(3,208+128),0);assert.equal(field(4,208+132),1);
  assert.deepEqual(Array.from(data.slice(colorOffset/4,colorOffset/4+3)),[91,92,93]);
  assert.throws(()=>seedLocalEmitterRecords({...manifest,bytesPerPixel:1024}));
});
