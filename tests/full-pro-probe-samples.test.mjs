import test from 'node:test';
import assert from 'node:assert/strict';
import {assertFullProSample,run} from '../tools/reconstructed-indirect-host-motion-gpu.mjs';

const pixel=(rgb,alpha=0x3c00)=>{
  const data=Buffer.alloc(8);
  [...rgb,alpha].forEach((v,i)=>data.writeUInt16LE(v,i*2));
  return data;
};
test('full-Pro sample guard admits bounded F16 rounding, not arbitrary image error',()=>{
  const expected=pixel([0x3c00,0x4000,0x0001]);
  assert.doesNotThrow(()=>assertFullProSample(pixel([0x3c02,0x4002,0x0003]),expected,0,2));
  assert.throws(()=>assertFullProSample(pixel([0x3c03,0x4000,0x0001]),expected,0,2),/F16 ULP/);
  assert.doesNotThrow(()=>assertFullProSample(pixel([0x3c04,0x4004,0x0005]),expected,0,4));
  assert.throws(()=>assertFullProSample(pixel([0x3c05,0x4000,0x0001]),expected,0,4),/F16 ULP/);
});
test('sample comparison preserves alpha and refuses nonfinite or negative radiance',()=>{
  const expected=pixel([0x3c00,0x3c00,0x3c00]);
  assert.throws(()=>assertFullProSample(pixel([0x3c00,0x3c00,0x3c00],0),expected,0,2));
  for(const value of [0x7e00,0x7c00,0xbc00])assert.throws(()=>assertFullProSample(pixel([value,0,0]),expected,0,2));
  for(const budget of [0,1,Infinity,NaN])assert.throws(()=>assertFullProSample(expected,expected,0,budget),/Explicit/);
});
test('unsupported probe mode rejects before creating output or GPU resources',async()=>{
  await assert.rejects(run(['not-a-path','not-a-path','implicit-full-render']),/Explicit indirect or full-pro/);
});
