import test from 'node:test';
import assert from 'node:assert/strict';
import { EARTH_AIR, opticalDepth, horizonCosine, buildOpticalDepthTable,
  sampleOpticalDepthTable } from '../tools/candidates/atmosphere-optical-depth-lut.mjs';

test('CPU radial integral agrees with the independent analytic vertical exponential', () => {
  for (const altitude of [0, 1, 1000, 50000, 99999, 100000]) {
    const expected = EARTH_AIR.scaleHeight * (Math.exp(-altitude / EARTH_AIR.scaleHeight)
      - Math.exp(-EARTH_AIR.thickness / EARTH_AIR.scaleHeight));
    const actual = opticalDepth(EARTH_AIR, altitude, 1, 16384);
    assert.ok(Math.abs(actual - expected) <= Math.max(1e-7, expected * 1e-7), `${altitude}: ${actual}/${expected}`);
  }
});

test('CPU table retains blocked-domain classification outside interpolation', () => {
  const table = buildOpticalDepthTable();
  for (const altitude of [0, 0.01, 100, 10000, 100000]) {
    const horizon = horizonCosine(EARTH_AIR.radius, altitude);
    assert.equal(sampleOpticalDepthTable(table, altitude, horizon - 1e-8), null);
    assert.ok(Number.isFinite(sampleOpticalDepthTable(table, altitude, horizon)));
    assert.ok(Number.isFinite(sampleOpticalDepthTable(table, altitude, 1)));
  }
  assert.equal(sampleOpticalDepthTable(table, EARTH_AIR.thickness, 1), 0);
});

test('CPU table error against its source quadrature stays below 0.2 percent absolute transmission', () => {
  const table = buildOpticalDepthTable();
  let random = 0x74a1c32;
  const next = () => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let worst = 0;
  for (let i = 0; i < 8192; i++) {
    const altitude = EARTH_AIR.thickness * next() ** 2;
    const horizon = horizonCosine(EARTH_AIR.radius, altitude);
    const cosine = horizon + (1 - horizon) * next() ** 2;
    const reference = opticalDepth(EARTH_AIR, altitude, cosine, table.samples);
    const sampled = sampleOpticalDepthTable(table, altitude, cosine);
    for (const extinction of [10.802e-6, 18.558e-6, 38.1e-6, 76.2e-6]) {
      worst = Math.max(worst, Math.abs(Math.exp(-extinction * reference) - Math.exp(-extinction * sampled)));
    }
  }
  console.log(`CPU-only LUT maximum absolute transmission error: ${worst}`);
  assert.ok(worst < 0.002, `Interpolation budget exceeded: ${worst}`);
});

test('legacy four-sample integration error is not mislabeled as table interpolation error', () => {
  const exact = EARTH_AIR.scaleHeight * (1 - Math.exp(-EARTH_AIR.thickness / EARTH_AIR.scaleHeight));
  const legacy = opticalDepth(EARTH_AIR, 0, 1, 4);
  const dense = opticalDepth(EARTH_AIR, 0, 1, 16384);
  assert.ok(Math.abs(dense - exact) / exact < 1e-7);
  assert.ok(Math.abs(legacy - exact) / exact > 0.1);
  console.log(`Legacy vertical optical-depth relative error: ${Math.abs(legacy - exact) / exact}`);
});

test('higher-quadrature CPU table meets transmission budget against a dense physical reference', () => {
  const table = buildOpticalDepthTable(EARTH_AIR, { samples: 128 });
  let worst = 0;
  for (const altitude of [0, 0.001, 0.1, 1, 100, 1000, 5000, 12000, 40000, 99999, 100000]) {
    const horizon = horizonCosine(EARTH_AIR.radius, altitude);
    for (const angle of [0, 0.0001, 0.001, 0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1]) {
      const cosine = Math.min(horizon + (1 - horizon) * angle ** 2, 1);
      const dense = opticalDepth(EARTH_AIR, altitude, cosine, 16384);
      const sampled = sampleOpticalDepthTable(table, altitude, cosine);
      for (const extinction of [10.802e-6, 18.558e-6, 38.1e-6, 76.2e-6]) {
        worst = Math.max(worst, Math.abs(Math.exp(-extinction * dense) - Math.exp(-extinction * sampled)));
      }
    }
  }
  console.log(`CPU-only high-quadrature LUT physical transmission error: ${worst}`);
  assert.ok(worst < 0.002, `Physical-reference budget exceeded: ${worst}`);
});

test('candidate input admission rejects invalid models, dimensions and queries', () => {
  for (const value of [0, -1, NaN, Infinity]) {
    assert.throws(() => buildOpticalDepthTable({ ...EARTH_AIR, radius: value }), RangeError);
  }
  assert.throws(() => buildOpticalDepthTable(EARTH_AIR, { width: 1 }), RangeError);
  assert.throws(() => buildOpticalDepthTable(EARTH_AIR, { samples: 0 }), RangeError);
  const table = buildOpticalDepthTable(EARTH_AIR, { width: 8, height: 8 });
  assert.throws(() => sampleOpticalDepthTable(table, -1, 1), RangeError);
  assert.throws(() => sampleOpticalDepthTable(table, 0, NaN), RangeError);
});
