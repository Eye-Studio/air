import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidFilmSpec, liquidFilmKernel, packLiquidFilmParameters,
  sampleLiquidFilmReference, LiquidFilmAbi } from '../engine/water/liquid-film.mjs';

const spec = createLiquidFilmSpec({ footprintM: .016 });
const volume = Math.fround(.008 ** 3);
const query = (x, z) => Float32Array.of(x, z, 0, 0);
const deposit = (x, z, v = volume) => Float32Array.of(x, z, v, 0);
const close = (actual, expected, tolerance = 1e-12) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
};

test('film canonical minimum, missing visits and f32 overflow are explicit', () => {
  const minimum = createLiquidFilmSpec({ footprintM: 1e-5 });
  assert.equal(minimum.footprintM, Math.fround(1e-5));
  assert.ok(liquidFilmKernel(0, 0, minimum.footprintM).heightWeight > 0);
  assert.throws(() => packLiquidFilmParameters(1, 1, { footprintM: spec.footprintM, floorY: 0 }), /canonical/);
  assert.throws(() => sampleLiquidFilmReference(query(0, 0), deposit(0, 0, 3e38), minimum), /f32 contribution/);
});

test('film reference preserves input records bitwise', () => {
  const q = query(.002, -.003), d = deposit(0, 0);
  const qb = new Uint32Array(q.buffer).slice(), db = new Uint32Array(d.buffer).slice();
  sampleLiquidFilmReference(q, d, spec);
  assert.deepEqual(new Uint32Array(q.buffer), qb);
  assert.deepEqual(new Uint32Array(d.buffer), db);
});

test('film has authored footprint, exact film32 ABI and bounded queries/visits', () => {
  assert.ok(Object.isFrozen(spec));
  const words = packLiquidFilmParameters(3, 2, spec);
  assert.equal(words.byteLength, LiquidFilmAbi.uniformBytes);
  assert.deepEqual([...words.slice(0, 4)], [3, 2, 8192, 0]);
  assert.deepEqual([...new Float32Array(words.buffer).slice(4)], [spec.footprintM, 0, 0, 0]);
  for (const [q, n] of [[0, 1], [4097, 1], [4096, 8192], [1, -1]])
    assert.throws(() => packLiquidFilmParameters(q, n, spec));
  assert.throws(() => packLiquidFilmParameters(1, 2, { ...spec, maxVisits: 1 }));
  assert.throws(() => createLiquidFilmSpec({ footprintM: NaN }));
  assert.throws(() => packLiquidFilmParameters(1, 1, { ...spec, footprintM: .016 }));
});

test('compact C2 film kernel has zero height and gradient at and outside footprint', () => {
  const r = spec.footprintM;
  const center = liquidFilmKernel(0, 0, r);
  close(center.heightWeight, 4 / (Math.PI * r * r));
  close(center.gradientX, 0); close(center.gradientZ, 0);
  for (const [x, z] of [[r, 0], [0, -r], [2 * r, 0]])
    assert.deepEqual(liquidFilmKernel(x, z, r), { heightWeight: 0, gradientX: 0, gradientZ: 0 });
  const near = liquidFilmKernel(r * (1 - 1e-6), 0, r);
  assert.ok(near.heightWeight < 1e-12); assert.ok(Math.abs(near.gradientX) < 3e-5);
});

test('independent radial Gauss quadrature proves integral equals volume at several footprints', () => {
  // Four-point quadrature is exact through degree7: K(r)*r has degree7.
  const nodes = [-.8611363115940526, -.3399810435848563, .3399810435848563, .8611363115940526];
  const weights = [.3478548451374538, .6521451548625461, .6521451548625461, .3478548451374538];
  for (const r of [1e-5, .008, .016, .4, 1]) {
    let integral = 0;
    for (let i = 0; i < 4; i++) {
      const radial = (nodes[i] + 1) * r / 2;
      integral += weights[i] * liquidFilmKernel(radial, 0, r).heightWeight * radial * r / 2 * 2 * Math.PI;
    }
    close(integral, 1);
    close(integral * volume, volume);
  }
});

test('overlapping deposits add volume and height rather than unioning away liquid', () => {
  const deposits = Float32Array.of(0, 0, volume, 0, 0, 0, 2 * volume, 0);
  const combined = sampleLiquidFilmReference(query(0, 0), deposits, spec);
  const one = sampleLiquidFilmReference(query(0, 0), deposit(0, 0), spec);
  close(combined.volumeM3, 3 * volume);
  close(combined.samples[0], 3 * one.samples[0]);
  const normal = [-combined.samples[1], 1, -combined.samples[2]];
  normal.forEach((v, i) => close(v, i === 1 ? 1 : 0));
});

test('sample gradients match independent finite differences and rebased translation', () => {
  const deposits = Float32Array.of(-.002, .003, volume, 0, .006, -.005, 2 * volume, 0);
  const q = query(.001, -.003), sampled = sampleLiquidFilmReference(q, deposits, spec);
  const step = 2e-6;
  for (const axis of [0, 1]) {
    const left = q.slice(), right = q.slice(); left[axis] -= step; right[axis] += step;
    const gradient = (sampleLiquidFilmReference(right, deposits, spec).samples[0]
      - sampleLiquidFilmReference(left, deposits, spec).samples[0]) / (right[axis] - left[axis]);
    close(sampled.samples[axis + 1], gradient, 2e-7);
  }
  const translated = deposits.slice(), tq = q.slice();
  for (let i = 0; i < translated.length; i += 4) translated[i] += .5;
  tq[0] += .5;
  const moved = sampleLiquidFilmReference(tq, translated, spec);
  close(moved.volumeM3, sampled.volumeM3);
  close(moved.samples[0], sampled.samples[0], 1e-8);
});

test('empty film is zero and malformed, nonlocal or precision-unsafe assignments reject', () => {
  assert.deepEqual([...sampleLiquidFilmReference(query(0, 0), new Float32Array(), spec).samples], [0, 0, 0, 0]);
  for (const p of [deposit(NaN, 0), deposit(0, 0, 0), deposit(0, 0, -1),
    Float32Array.of(0, 0, volume, 1), deposit(4097, 0)])
    assert.throws(() => sampleLiquidFilmReference(query(0, 0), p, spec));
  assert.throws(() => sampleLiquidFilmReference(query(4096, 0), deposit(0, 0), createLiquidFilmSpec({ footprintM: .001 })));
  assert.throws(() => sampleLiquidFilmReference(Float32Array.of(0, 0, 1, 0), deposit(0, 0), spec));
});
