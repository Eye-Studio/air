import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidSurfaceSpec, reconstructLiquidSurfaceReference } from '../engine/water/surface-field.mjs';
import { fitLiquidSurfaceDomain } from '../engine/water/surface-domain.mjs';

const f32 = Math.fround;
const defaults = {
  min: [-.2, -.2, -.2],
  step: [.04, .04, .04],
  dimensions: [11, 11, 11],
  support: .08,
  particleVolume: .000512,
  isoLevel: .5,
  bucketCount: 4096,
  maxVisits: 4096,
};
const spec = () => createLiquidSurfaceSpec(defaults);

function pack(points) {
  const out = new Float32Array(points.length * 4);
  for (let i = 0; i < points.length; i++) {
    out.set(points[i], i * 4);
    out[i * 4 + 3] = 1;
  }
  return out;
}

function assertSupportContained(positions, fitted) {
  const count = positions.length >> 2;
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const p = positions[i * 4 + k];
      assert.ok(p - fitted.support >= fitted.min[k]);
      assert.ok(p + fitted.support <= fitted.max[k]);
    }
  }
}

test('empty positions retain the original canonical specification', () => {
  const s = spec();
  assert.equal(fitLiquidSurfaceDomain(new Float32Array(), s), s);
  assert.deepEqual(s.step, defaults.step.map(Math.fround));
});

test('uses an unsnapped origin when support fits exactly and rounds extrema outward', () => {
  const tight = createLiquidSurfaceSpec({ ...defaults, min: [0,0,0], step: [.125,.125,.125], dimensions: [3,3,3], support: .125 });
  const fitted = fitLiquidSurfaceDomain(pack([[.0625,.0625,.0625]]), tight);
  assert.deepEqual(fitted.min, [-.0625,-.0625,-.0625]);
  assertSupportContained(pack([[.0625,.0625,.0625]]), fitted);
  const rounded = createLiquidSurfaceSpec({ ...defaults, support: Math.fround(.1250000149011612), step: [.125,.125,.125], dimensions: [5,5,5] });
  const other = fitLiquidSurfaceDomain(pack([[1,1,1]]), rounded);
  assertSupportContained(pack([[1,1,1]]), other);
});

test('translation several meters recenters without adding an f64 world origin', () => {
  const s = spec();
  const offset = [3.2, -4.6, 5.1];
  const positions = pack([[offset[0], offset[1], offset[2]], [offset[0] + .05, offset[1] - .03, offset[2] + .02]]);
  const fitted = fitLiquidSurfaceDomain(positions, s);
  assert.deepEqual(fitted.step, s.step);
  assert.deepEqual(fitted.dimensions, s.dimensions);
  assert.equal(fitted.support, s.support);
  assert.equal(fitted.particleVolume, s.particleVolume);
  assert.equal(fitted.isoLevel, s.isoLevel);
  assert.equal(fitted.bucketCount, s.bucketCount);
  assert.equal(fitted.maxVisits, s.maxVisits);
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(fitted.min[k] - offset[k]) < 1);
    assert.ok(Math.abs(fitted.min[k]) < 64);
    assert.ok(Math.abs(fitted.max[k]) < 64);
  }
  assertSupportContained(positions, fitted);
  reconstructLiquidSurfaceReference(positions, fitted);
});

test('exact step and resolution are preserved; overflow never coarsens', () => {
  const s = spec();
  const ok = pack([[0, 0, 0], [.05, -.04, .03]]);
  const fitted = fitLiquidSurfaceDomain(ok, s);
  assert.deepEqual(fitted.step, s.step);
  assert.deepEqual(fitted.dimensions, s.dimensions);
  assert.notEqual(fitted, s);

  const overflow = pack([[-.15, 0, 0], [.35, 0, 0]]);
  assert.throws(() => fitLiquidSurfaceDomain(overflow, s), /capacity/);
  assert.deepEqual(s.step, defaults.step.map(Math.fround));
});

test('support containment holds after f32 rounding on snapped gridMin', () => {
  const s = createLiquidSurfaceSpec({
    ...defaults,
    min: [0, 0, 0],
    step: [.1, .1, .1],
    dimensions: [9, 9, 9],
    support: .07,
  });
  // Values chosen so f32(p±support) and floor(lower/step)*step disagree in double.
  const positions = pack([[.13, -.17, .19], [.11, -.15, .21]]);
  const fitted = fitLiquidSurfaceDomain(positions, s);
  assert.deepEqual(fitted.step, s.step);
  assertSupportContained(positions, fitted);
  for (let k = 0; k < 3; k++) {
    let lower = Infinity;
    for (let i = 0; i < 2; i++) lower = Math.min(lower, f32(positions[i * 4 + k] - s.support));
    assert.ok(fitted.min[k] <= lower);
  }
});

test('rejects nonfinite, sparse-length and malformed packed inputs', () => {
  const s = spec();
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, 0, 0]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, 0, 0, 1, 2]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, 0, NaN, 1]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array([0, Infinity, 0, 1]), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(new Float32Array(8193 * 4), s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain([0, 0, 0, 1], s), /finite local vec4/);
  assert.throws(() => fitLiquidSurfaceDomain(pack([[0, 0, 0]]), { ...s }), /canonical/);
});

test('rejects unrepresentable local or hash range after recentering', () => {
  const s = createLiquidSurfaceSpec({
    ...defaults,
    min: [0, 0, 0],
    step: [1, 1, 1],
    dimensions: [3, 3, 3],
    support: .5,
  });
  const far = pack([[4000, 0, 0]]);
  assert.throws(() => fitLiquidSurfaceDomain(far, s), /local|hash|range|capacity/);
});
