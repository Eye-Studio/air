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

test('wet seed covers all four1024B continuation lanes and mixed dry/sky/unsupported states',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-compile-20261111/',import.meta.url),[]);
  const dry=JSON.parse(e.blob(e.archive.cases['serial-compile'].files['probe/candidate-manifest.json']));
  const member=(name,offset)=>({name,offset});
  const manifest={...dry,primaryWater:true,bytesPerPixel:1024,layouts:{...dry.layouts,
    SpecularContinuationPixel:{stride:1024,members:[member('isSpecular',0),member('base',16),member('parent',208)]},
    SpecularContinuationParent:{members:[member('waterMode',96),member('rayCount',108),member('leaves',112)]}}};
  const seed=seedLocalEmitterRecords(manifest);
  assert.equal(seed.stride,1024);assert.equal(seed.data.byteLength,65536);assert.equal(seed.leafCapacity,4);
  assert.deepEqual(seed.colorOffsets,[480,656,832,1008]);
  assert.deepEqual(seed.activeLeaves.slice(0,9),[4,2,4,1,1,2,1,0,0]);
  const value=(i,j,byte)=>seed.data[(i*1024+320+j*176+byte)/4];
  for(let j=0;j<4;j++){
    assert.equal(value(0,j,144),1);assert.equal(value(2,j,144),2);
    assert.equal(value(10,j,144),3);assert.equal(value(15,j,144),4);assert.equal(value(13,j,144),0);
    assert.equal(value(0,j,140),2+j*1.25);
  }
});
