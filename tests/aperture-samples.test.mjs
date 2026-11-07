import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildApertureSamples } from '../engine/render/aperture-samples.mjs';
import { packApertureVisibilityFrame } from '../engine/render/aperture-visibility-frame.mjs';
import { discCdf } from '../tools/dof-hidden-plane-reference.mjs';

test('defaults and seeds are deterministic immutable normal arrays without random state', () => {
  const a = buildApertureSamples();
  assert.equal(a.length, 16); assert.deepEqual(a, buildApertureSamples({ count: 16, seed: 0 }));
  assert.notDeepEqual(a, buildApertureSamples({ seed: 1 }));
  // Fixed adjacent seeds must rotate the first stratum substantially, not by
  // the old 2*pi/2^32 increment. This is not a temporal-policy guarantee.
  const first = a[0].lens, adjacent = buildApertureSamples({ seed: 1 })[0].lens;
  const cosine = (first[0] * adjacent[0] + first[1] * adjacent[1]) / (Math.hypot(...first) * Math.hypot(...adjacent));
  assert.ok(cosine < Math.cos(.25), 'Seeds 0 and 1 must differ by more than .25 radians');
  assert.deepEqual(buildApertureSamples({ seed: 0xffffffff }), buildApertureSamples({ seed: 0xffffffff }));
  assert.ok(Array.isArray(a) && Object.isFrozen(a));
  for (const sample of a) {
    assert.ok(Object.isFrozen(sample) && Array.isArray(sample.lens) && Object.isFrozen(sample.lens));
    assert.throws(() => { sample.lens[0] = 99; }, TypeError);
    assert.throws(() => { sample.weight = 99; }, TypeError);
  }
  assert.throws(() => a.push({}), TypeError);
  assert.notEqual(a, buildApertureSamples()); assert.notEqual(a[0].lens, buildApertureSamples()[0].lens);
  assert.doesNotMatch(readFileSync(new URL('../engine/render/aperture-samples.mjs', import.meta.url), 'utf8'), /Math\.random|var<|window\./);
});

test('every allowed count has F32 quarter turns, unit-disc containment and equal area weights', () => {
  for (let count = 4; count <= 4096; count += 4) {
    const samples = buildApertureSamples({ count, seed: 0x414952 });
    assert.equal(samples.length, count);
    for (let i = 0; i < count; i += 4) {
      const [x, y] = samples[i].lens;
      assert.deepEqual(samples.slice(i, i + 4).map(s => s.lens), [[x, y], [-y, x], [-x, -y], [y, -x]]);
      assert.ok(x * x + y * y < 1);
      const targetR2 = (i / 4 + .5) / (count / 4);
      assert.ok(Math.abs(x * x + y * y - targetR2) < 1e-7);
      for (let j = 0; j < 4; j++) {
        assert.equal(samples[i + j].weight, 1 / count);
        samples[i + j].lens.forEach(v => assert.ok(Number.isFinite(v) && Object.is(v, Math.fround(v))));
      }
    }
  }
});

test('quartet centering and covariance preserve the disc second moment within F32 rounding', () => {
  for (const count of [4, 12, 16, 64, 1024, 4096]) for (const seed of [0, 1, 0xdeadbeef, 0xffffffff]) {
    const samples = buildApertureSamples({ count, seed });
    let x = 0, y = 0, xx = 0, yy = 0, xy = 0, total = 0;
    for (let i = 0; i < count; i += 4) {
      const quartet = samples.slice(i, i + 4);
      // Pair antipodes when checking exact cancellation; ordinary serial
      // floating-point accumulation need not produce a bit-exact zero.
      for (let axis = 0; axis < 2; axis++) {
        assert.equal(quartet[0].lens[axis] + quartet[2].lens[axis], 0);
        assert.equal(quartet[1].lens[axis] + quartet[3].lens[axis], 0);
      }
    }
    for (const { lens: [a, b], weight } of samples) {
      total += weight; x += a * weight; y += b * weight;
      xx += a * a * weight; yy += b * b * weight; xy += a * b * weight;
    }
    assert.ok(Math.abs(total - 1) < 1e-12);
    assert.ok(Math.abs(x) < 1e-15 && Math.abs(y) < 1e-15 && Math.abs(xy) < 1e-15);
    assert.ok(Math.abs(xx - yy) < 1e-14);
    assert.ok(Math.abs(xx + yy - .5) < 1e-7);
    assert.ok(Math.abs(xx - .25) < 1e-7 && Math.abs(yy - .25) < 1e-7);
  }
});

test('samples round-trip unchanged through the optical packet packer', () => {
  for (const seed of [0, 123, 0xffffffff]) for (const sample of buildApertureSamples({ count: 4096, seed })) {
    const bytes = packApertureVisibilityFrame({ lens: sample.lens, enabled: true });
    const fields = new Float32Array(bytes.buffer, bytes.byteOffset, 4);
    assert.ok(Object.is(fields[0], sample.lens[0]) && Object.is(fields[1], sample.lens[1]));
    assert.equal(fields[2], 1); assert.equal(fields[3], 0);
  }
});

test('4096 finite samples agree with analytic disc CDF within .005 on fixed half-plane cuts', () => {
  for (const seed of [0, 0x414952, 0xffffffff]) {
    const samples = buildApertureSamples({ count: 4096, seed });
    for (let i = -40; i <= 40; i++) {
      const cutoff = i / 40;
      const observed = samples.reduce((sum, s) => sum + (s.lens[0] <= cutoff ? s.weight : 0), 0);
      assert.ok(Math.abs(observed - discCdf(cutoff)) < .005, `seed=${seed}, cutoff=${cutoff}, observed=${observed}`);
    }
  }
  // A finite quadrature regression, not exact aperture integration or an image gate.
});

test('invalid sample counts and non-uint32 seeds fail closed', () => {
  for (const count of [0, 1, 3, 5, 4097, 4100, -4, 4.5, NaN, Infinity, '16', null, true])
    assert.throws(() => buildApertureSamples({ count }), RangeError);
  for (const seed of [-1, 0x100000000, .5, NaN, Infinity, '0', null, true])
    assert.throws(() => buildApertureSamples({ seed }), RangeError);
});
