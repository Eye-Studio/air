import test from 'node:test';
import assert from 'node:assert/strict';
import {GLASS_DIAGNOSTIC_COLORS,countGlassOpticalDiagnostics} from '../engine/water/optical-diagnostics.mjs';
test('optical acceptance counts every diagnostic family including cap origins',()=>{
  const pixels=new Uint8Array(Object.values(GLASS_DIAGNOSTIC_COLORS).flatMap(color=>[...color,255]));
  const report=countGlassOpticalDiagnostics(pixels);
  assert.equal(report.invalidPixels,Object.keys(GLASS_DIAGNOSTIC_COLORS).length-1);assert.equal(report.exhaustedPixels,1);
  assert.ok(Object.values(report.diagnostics).every(n=>n===1));
  assert.equal(report.samples.length,16);
  assert.deepEqual(report.samples[0],{pixelIndex:0,family:'camera'});
});
test('ordinary colors and transparent pixels are not diagnosed; malformed bytes reject',()=>{
  const result=countGlassOpticalDiagnostics(new Uint8ClampedArray([128,128,128,255,255,0,255,0]));
  assert.equal(result.invalidPixels,0);assert.equal(result.exhaustedPixels,0);
  for(const bad of [[],new Float32Array(4),new Uint8Array(3)])assert.throws(()=>countGlassOpticalDiagnostics(bad));
});
