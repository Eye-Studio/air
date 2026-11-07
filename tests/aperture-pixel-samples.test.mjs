import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { packAperturePixelFrame, sampleAperturePixel } from '../engine/render/aperture-pixel-samples.mjs';

const context = { window: {} };
const source = readFileSync(new URL('../shaders/webgpu/ray-aperture-pixel-sampling.js', import.meta.url), 'utf8');
vm.runInNewContext(source, context);
const code = context.window.EngineShaderChunks.webgpuRay.createRayAperturePixelSamplingWGSL();
const sample = (index, count = 16, pixel = [10, 20], seed = 0) => sampleAperturePixel({ pixel, sampleIndex: index, count, seed });

test('16B packet snapshots strict uint32 sequence fields and explicit Off', () => {
  const a = packAperturePixelFrame({ sampleIndex: 3, count: 16, seed: 0xffffffff, enabled: true });
  assert.equal(a.byteLength, 16); assert.deepEqual([...new Uint32Array(a.buffer)], [3, 16, 0xffffffff, 1]);
  const b = packAperturePixelFrame({ sampleIndex: 0, count: 4 });
  assert.deepEqual([...new Uint32Array(b.buffer)], [0, 4, 0, 0]); assert.notEqual(a.buffer, b.buffer);
});

test('pixel, quartet and avalanche seed variation are deterministic without global randomness', () => {
  assert.deepEqual(sample(7), sample(7));
  assert.notDeepEqual(sample(0), sample(0, 16, [11, 20]));
  assert.notDeepEqual(sample(0), sample(0, 16, [10, 20], 1));
  assert.notDeepEqual(sample(0), sample(4));
  assert.deepEqual(sample(3, 4096, [0xffffffff, 0xffffffff], 0xffffffff), sample(3, 4096, [0xffffffff, 0xffffffff], 0xffffffff));
  assert.doesNotMatch(source, /Math\.random|@group|@compute|var<private>/);
});

test('quartets share exact F32 radii and quarter turns with unit-disc containment', () => {
  for (const count of [4, 8, 12, 16, 64, 4096]) for (const pixel of [[0, 0], [17, 93], [0xffffffff, 0]])
    for (let i = 0; i < count; i += 4) {
      const [x, y] = sample(i, count, pixel, 42);
      assert.deepEqual([sample(i, count, pixel, 42), sample(i + 1, count, pixel, 42), sample(i + 2, count, pixel, 42), sample(i + 3, count, pixel, 42)],
        [[x, y], [-y, x], [-x, -y], [y, -x]]);
      assert.ok(x * x + y * y <= 1);
      assert.ok(Object.is(x, Math.fround(x)) && Object.is(y, Math.fround(y)));
      const r2 = x * x + y * y, strata = count / 4, q = i / 4;
      // Allow only coordinate/F32 boundary rounding, not another radial law.
      assert.ok(r2 >= q / strata - 3e-6 && r2 <= (q + 1) / strata + 3e-6);
    }
});

test('64x64-pixel finite distributions at N4..16 have disc centroid/covariance moments', () => {
  for (const count of [4, 8, 12, 16]) {
    let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
    for (let py = 0; py < 64; py++) for (let px = 0; px < 64; px++) for (let index = 0; index < count; index++) {
      const [a, b] = sample(index, count, [px, py], 0x414952);
      assert.ok(Number.isFinite(a) && Number.isFinite(b) && a * a + b * b <= 1);
      x += a; y += b; xx += a * a; yy += b * b; xy += a * b;
    }
    const n = 4096 * count;
    assert.ok(Math.abs(x / n) < 1e-12 && Math.abs(y / n) < 1e-12 && Math.abs(xy / n) < 1e-12);
    assert.ok(Math.abs((xx + yy) / n - .5) < .01);
    assert.ok(Math.abs(xx / n - .25) < .01 && Math.abs(yy / n - .25) < .01);
    assert.ok(Math.abs(xx - yy) / n < 1e-12);
  }
});

test('WGSL retains integer hash, guarded midpoint/sequence, one base trig point and exact turns', () => {
  assert.match(code, /fn aperturePixelSequenceValid\(sequence: vec4u\) -> bool/);
  assert.match(code, /fn aperturePixelLensAt\(pixel: vec2u, sequence: vec4u\) -> vec2f/);
  assert.match(code, /sequence\.w == 1u/); assert.match(code, /sequence\.y % 4u == 0u/);
  assert.match(code, /sequence\.x < sequence\.y/); assert.match(code, /sequence\.y <= 4096u/);
  for (const constant of ['0x7feb352d', '0x846ca68b', '0x9e3779b9', '0xa511e9b3', '0x63d83595']) assert.ok(code.includes(constant));
  assert.match(code, /sqrt\(\(f32\(q\) \+ radial\) \/ f32\(strata\)\)/);
  assert.equal((code.match(/cos\(angle\)/g) || []).length, 1); assert.equal((code.match(/sin\(angle\)/g) || []).length, 1);
  assert.match(code, /return vec2f\(-point.y, point.x\)/); assert.match(code, /return -point/);
  assert.match(code, /return vec2f\(point.y, -point.x\)/);
});

test('malformed counts/index/seeds/pixels and enabled types reject', () => {
  for (const count of [0, 3, 5, 4097, 4100, NaN, Infinity, '16', null])
    assert.throws(() => sampleAperturePixel({ pixel: [0, 0], sampleIndex: 0, count }), RangeError);
  for (const sampleIndex of [-1, 16, .5, NaN, undefined]) assert.throws(() => sample(sampleIndex), RangeError);
  for (const seed of [-1, 0x100000000, .5, NaN, '0', null]) assert.throws(() => sample(0, 16, [0, 0], seed), RangeError);
  for (const pixel of [Array(2), [0], [-1, 0], [0, 1.5], [Infinity, 0], new Uint32Array(2), null])
    assert.throws(() => sampleAperturePixel({ pixel, sampleIndex: 0, count: 4 }), RangeError);
  assert.throws(() => packAperturePixelFrame({ sampleIndex: 0, count: 4, enabled: 1 }), RangeError);
});
