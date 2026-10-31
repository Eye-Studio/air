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
