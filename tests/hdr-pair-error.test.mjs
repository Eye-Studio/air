import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHdrPair } from '../engine/render/hdr-pair-error.mjs';

function rows(pixels, width = 1, bytesPerRow = 256) {
  const height = pixels.length / width, bytes = new Uint8Array(bytesPerRow * height).fill(0x7e);
  const data = new DataView(bytes.buffer);
  pixels.forEach((pixel, i) => pixel.forEach((word, c) => data.setUint16(Math.floor(i / width) * bytesPerRow + i % width * 8 + c * 2, word, true)));
  return bytes;
}
const rgba = [0x3c00, 0x4000, 0x4400, 0x3c00]; // 1,2,4,1
test('identical padded F16 rows pass with exact metrics, finite alpha, no mutation', () => {
  const baseline = rows([rgba, rgba]), candidate = baseline.slice(), before = baseline.slice();
  const result = analyzeHdrPair({ width: 1, height: 2, bytesPerRow: 256, baseline, candidate });
  assert.equal(result.status, 'PASS'); assert.equal(result.components, 6);
  assert.equal(result.failedPixels, 0); assert.deepEqual(result.failedPixelSamples, []); assert.equal(result.samplesTruncated, false);
  assert.deepEqual(result.absolute, { max: 0, p99: 0, mean: 0 });
  assert.deepEqual(result.policy, { absolute: 1e-4, relative: .01, darkFloor: .01 });
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.absolute));
  assert.deepEqual(baseline, before); assert.deepEqual(candidate, before);
  assert.match(result.scope, /Not a continuous/);
});
test('component gate reports max/p99/mean and worst pixel, not a relative-only near-black test', () => {
  const baseline = rows([rgba]), small = rows([[0x3c08, ...rgba.slice(1)]]), large = rows([[0x3c10, ...rgba.slice(1)]]);
  const common = { width: 1, height: 1, bytesPerRow: 256, baseline };
  assert.equal(analyzeHdrPair({ ...common, candidate: small }).status, 'PASS');
  const result = analyzeHdrPair({ ...common, candidate: large });
  assert.equal(result.status, 'FAIL'); assert.equal(result.failedComponents, 1);
  assert.equal(result.absolute.max, .015625); assert.equal(result.absolute.p99, .015625);
  assert.equal(result.absolute.mean, .015625 / 3); assert.equal(result.relative.max, .015625);
  assert.deepEqual(result.worstPixel, { x: 0, y: 0, channel: 0, baseline: 1, candidate: 1.015625, absolute: .015625, relative: .015625 });
});
test('signed zero, subnormal and negative HDR decode correctly; alpha errors are finite-only', () => {
  const baseline = rows([[0x8000, 1, 0xbc00, 0]]), candidate = rows([[0, 2, 0x3c00, 0x3c00]]);
  const result = analyzeHdrPair({ width: 1, height: 1, bytesPerRow: 256, baseline, candidate });
  assert.equal(result.absolute.max, 2); assert.equal(result.failedComponents, 1);
  assert.equal(result.worstPixel.baseline, -1); assert.equal(result.worstPixel.channel, 2);
  assert.ok(result.relative.mean > 0);
});
test('NaN/infinity in any RGBA component and poisoned candidate reject; padding is ignored', () => {
  for (const word of [0x7e00, 0x7c00, 0xfc00]) for (let c = 0; c < 4; c++) for (const side of ['baseline', 'candidate']) {
    const input = { width: 1, height: 1, bytesPerRow: 256, baseline: rows([rgba]), candidate: rows([rgba]) };
    new DataView(input[side].buffer).setUint16(c * 2, word, true);
    assert.throws(() => analyzeHdrPair(input), /Nonfinite/);
  }
  assert.throws(() => analyzeHdrPair({ width: 1, height: 1, bytesPerRow: 256, baseline: rows([rgba]), candidate: new Uint8Array(256).fill(0xff) }), /Nonfinite/);
});
test('layout/type/budget failures reject without GPU-specific row-alignment assumptions', () => {
  const good = { width: 1, height: 1, bytesPerRow: 256, baseline: rows([rgba]), candidate: rows([rgba]) };
  for (const patch of [{ width: 0 }, { height: NaN }, { width: 1000001 }, { bytesPerRow: 7 },
    { bytesPerRow: 9 }, { baseline: [] }, { candidate: new Uint8Array(1) }]) assert.throws(() => analyzeHdrPair({ ...good, ...patch }));
  assert.equal(analyzeHdrPair({ ...good, bytesPerRow: 8 }).status, 'PASS');
});

test('three failed components at one pixel vs three distinct failed pixels are counted independently', () => {
  const unit=[0x3c00,0x3c00,0x3c00,0x3c00],large=[0x4000,0x4000,0x4000,0x3c00];
  const one=analyzeHdrPair({width:1,height:1,bytesPerRow:256,baseline:rows([unit]),candidate:rows([large])});
  assert.equal(one.failedComponents,3);assert.equal(one.failedPixels,1);assert.equal(one.samplesTruncated,false);
  assert.deepEqual(one.failedPixelSamples,[{x:0,y:0,baseline:[1,1,1],candidate:[2,2,2],failedChannels:[0,1,2]}]);
  const pixels=[0,1,2].map(channel=>unit.map((word,i)=>i===channel?0x4000:word));
  const three=analyzeHdrPair({width:3,height:1,bytesPerRow:256,baseline:rows([unit,unit,unit],3),candidate:rows(pixels,3)});
  assert.equal(three.failedComponents,3);assert.equal(three.failedPixels,3);
  assert.deepEqual(three.failedPixelSamples.map(p=>({x:p.x,y:p.y,channels:p.failedChannels})),
    [{x:0,y:0,channels:[0]},{x:1,y:0,channels:[1]},{x:2,y:0,channels:[2]}]);
  assert.equal(three.absolute.mean,1/3);assert.equal(three.absolute.max,1);assert.equal(three.absolute.p99,1);
});

test('sample budget truncates at sixteen unique row-major pixels while counting all failures', () => {
  const unit=[0x3c00,0x3c00,0x3c00,0x3c00],large=[0x4000,0x3c00,0x3c00,0x3c00];
  for(const count of [16,20]){
    const baseline=rows(Array.from({length:count},()=>unit),4),candidate=rows(Array.from({length:count},()=>large),4);
    const result=analyzeHdrPair({width:4,height:count/4,bytesPerRow:256,baseline,candidate});
    assert.equal(result.failedComponents,count);assert.equal(result.failedPixels,count);assert.equal(result.failedPixelSamples.length,16);
    assert.equal(result.samplesTruncated,count>16);assert.equal(new Set(result.failedPixelSamples.map(p=>p.x+','+p.y)).size,16);
    assert.deepEqual(result.failedPixelSamples.map(p=>[p.x,p.y]),Array.from({length:16},(_,i)=>[i%4,Math.floor(i/4)]));
    assert.ok(Object.isFrozen(result.failedPixelSamples));
    for(const sample of result.failedPixelSamples){
      assert.ok(Object.isFrozen(sample)&&Object.isFrozen(sample.baseline)&&Object.isFrozen(sample.candidate)&&Object.isFrozen(sample.failedChannels));
      assert.ok([...sample.baseline,...sample.candidate].every(v=>Number.isFinite(v)&&Math.fround(v)===v));
    }
    baseline.fill(0);candidate.fill(0);assert.deepEqual(result.failedPixelSamples[0].baseline,[1,1,1]);
    assert.deepEqual(result.failedPixelSamples[0].candidate,[2,1,1]);
  }
});

test('nonfinite late pixels and alpha still reject even after failure-sample budget is exhausted', () => {
  const good=[0x3c00,0x3c00,0x3c00,0x3c00],bad=[0x4000,0x4000,0x4000,0x3c00];
  for(const side of ['baseline','candidate'])for(const channel of [0,3]){
    const input={width:1,height:20,bytesPerRow:256,baseline:rows(Array(20).fill(good)),candidate:rows(Array(20).fill(bad))};
    new DataView(input[side].buffer).setUint16(19*256+channel*2,0x7e00,true);
    assert.throws(()=>analyzeHdrPair(input),/Nonfinite HDR at 0,19/);
  }
});
