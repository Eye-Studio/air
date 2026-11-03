import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeographicPointReference } from '../tools/reference/geographic-point-root.mjs';

function fixture({ width = 9, height = 9, origin = [-0.04, 0.04], step = [0.01, -0.01], blendCells = 1,
  value = () => 100, byteOffset = 0, radius = 6371000, metadata: overrides = {} } = {}) {
  const bytes = new Uint8Array(new ArrayBuffer(width * height * 4 + byteOffset), byteOffset);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) view.setFloat32((y * width + x) * 4, value(x, y), true);
  const metadata = { width, height, origin, step, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', ...overrides };
  return createGeographicPointReference({ bytes, metadata, blendCells, radius });
}
const ray = (r, h = 1100, end = 2000) => ({ origin: r.geographicOrigin({ latitude: 0, longitude: 0, height: h }), direction: [0, 0, -1], end });

test('flat field gives unique first root and full analytic prefix witness', () => {
  const r = fixture();
  const result = r.solve(ray(r));
  assert.ok(Math.abs(result.root - 1000) < 1e-8);
  assert.ok(Math.abs(result.residual) < 1e-8);
  assert.ok(result.bracket[0] <= result.root && result.root <= result.bracket[1]);
  assert.equal(result.prefixWitness.allPrefixPureCore, true);
  assert.equal(result.prefixWitness.strictlyDecreasing, true);
  assert.ok(result.prefixWitness.fieldDerivativeUpper < -1e-6);
  assert.match(result.prefixWitness.scope, /not outward-rounded.*GPU-f32/);
});
test('bilinear slope uses exact little-endian f32 values with unaligned byte offset', () => {
  const r = fixture({ byteOffset: 1, value: (x, y) => 0.1 + 2 * x + 3 * y });
  const p = r.geographicOrigin({ latitude: 0.0025, longitude: 0.0025, height: 100 });
  const s = r.samplePosition(p);
  const u = s.coordinate[0] - 4;
  const v = s.coordinate[1] - 3;
  const expected = (Math.fround(17.1) * (1 - u) + Math.fround(19.1) * u) * (1 - v)
    + (Math.fround(20.1) * (1 - u) + Math.fround(22.1) * u) * v;
  assert.equal(s.height, expected);
  assert.ok(Math.abs(r.solve(ray(r)).root - (1100 - Math.fround(20.1))) < 1e-8);
});
test('rejects wrong direction length, inside start, missing end sign, invalid end', () => {
  const r = fixture();
  assert.throws(() => r.solve({ ...ray(r), direction: [0, 0, -2] }), /unit/);
  assert.throws(() => r.solve(ray(r, 50)), /F0/);
  assert.throws(() => r.solve(ray(r, 1100, 500)), /F0/);
  for (const end of [0, -1, 50001, Infinity, NaN]) assert.throws(() => r.solve({ ...ray(r), end }), /end/);
});
test('rejects derivative uncertainty even when endpoint signs cross', () => {
  const r = fixture({ value: (x) => x % 2 ? 10000 : -12000 });
  const o = r.geographicOrigin({ latitude: 0, longitude: 0, height: 1100 });
  assert.throws(() => r.solve({ origin: o, direction: [0.6, 0, -0.8], end: 2000 }), /derivative/);
});
test('outside and blended prefix cannot be fabricated or clamped', () => {
  const r = fixture();
  for (const longitude of [-0.04, -0.035, -0.03, 0.04, 1]) {
    assert.throws(() => r.samplePosition(r.geographicOrigin({ latitude: 0, longitude, height: 1000 })), /pure core/);
  }
  assert.throws(() => r.solve({ ...ray(r), direction: [0.8, 0, -0.6], end: 10000 }), /pure core/);
});
test('small curved grid: endpoints inside but interior latitude extremum outside is rejected', () => {
  const r = fixture({ width: 5, height: 5, origin: [-2, 45.999], step: [1, -0.5], blendCells: 0, radius: 20000, value: () => 0 });
  const a = r.geographicOrigin({ latitude: 45.998, longitude: -1, height: 1000 });
  const b = r.geographicOrigin({ latitude: 45.998, longitude: 1, height: -10 });
  const delta = b.map((v, i) => v - a[i]);
  const length = Math.hypot(...delta);
  // Both endpoints are in core; the great-circle latitude bulge leaves it.
  r.samplePosition(a); r.samplePosition(b);
  assert.throws(() => r.solve({ origin: a, direction: delta.map((v) => v / length), end: length }), /pure core/);
});
test('antimeridian source-center unwrap preserves samples and a crossing ray', () => {
  const r = fixture({ origin: [179.96, 0.04] });
  const p = r.geographicOrigin({ latitude: 0, longitude: -179.99, height: 1100 });
  assert.ok(Math.abs(r.samplePosition(p).coordinate[0] - 5) < 1e-8);
  const length = Math.hypot(...p);
  const hit = r.solve({ origin: p, direction: p.map((v) => -v / length), end: 2000 });
  assert.ok(Math.abs(hit.root - 1000) < 1e-8);
});
test('accepted oblique sloped ray encloses dense independent prefix observations', () => {
  const r = fixture({ value: (x, y) => 20 * x + 10 * y });
  const input = { ...ray(r), direction: [0.3, 0.1, -Math.sqrt(0.9)], end: 1800 };
  const result = r.solve(input);
  const w = result.prefixWitness;
  assert.ok(w.K > 0 && w.angularHeightGradientBound > 0);
  let previous = Infinity;
  for (let i = 0; i <= 1000; i++) {
    const t = input.end * i / 1000;
    const p = input.origin.map((v, j) => v + t * input.direction[j]);
    const sample = r.samplePosition(p);
    assert.ok(sample.field < previous);
    previous = sample.field;
    sample.coordinate.forEach((c, j) => assert.ok(c >= w.coordinateRanges[j][0] - 1e-8 && c <= w.coordinateRanges[j][1] + 1e-8));
  }
  const lo = r.samplePosition(input.origin.map((v, j) => v + result.bracket[0] * input.direction[j])).field;
  const hi = r.samplePosition(input.origin.map((v, j) => v + result.bracket[1] * input.direction[j])).field;
  assert.ok(lo >= 0 && hi <= 0);
});
test('gradient uses neighbors outside core and cosine of entire resource latitude', () => {
  const r = fixture({ origin: [-0.04, 70.04], value: (x, y) => x === 0 && y === 0 ? 200 : 100 });
  const origin = r.geographicOrigin({ latitude: 70, longitude: 0, height: 1100 });
  const length = Math.hypot(...origin);
  const w = r.solve({ origin, direction: origin.map((v) => -v / length), end: 2000 }).prefixWitness;
  assert.equal(w.maxNeighborDx, 100);
  assert.equal(w.maxNeighborDy, 100);
  assert.equal(w.cosMaxAbsLatitude, Math.cos(70.04 * Math.PI / 180));
});
test('singular and ambiguous horizontal prefixes are rejected', () => {
  const r = fixture();
  assert.throws(() => r.solve({ origin: [1, 6371000, 0], direction: [-1, 0, 0], end: 2 }), /horizontal/);
});
test('typed-array ray inputs do not quantize f64 ray evaluation', () => {
  const r = fixture({ value: () => 100.125 });
  const input = ray(r);
  const hit = r.solve({ ...input, origin: new Float32Array(input.origin), direction: new Float32Array(input.direction) });
  assert.ok(Math.abs(hit.root - 999.875) < 1e-8);
  assert.ok(Math.abs(hit.residual) < 1e-8);
});
test('three-point grid and inclusive source height limits are supported', () => {
  for (const height of [-12000, 10000]) {
    const r = fixture({ width: 3, height: 3, origin: [-0.01, 0.01], blendCells: 0, value: () => height });
    assert.equal(r.samplePosition(r.geographicOrigin({ latitude: 0, longitude: 0, height: 0 })).height, height);
  }
});
test('metadata, domain, dimensions, source heights and nonfinite rays fail closed', () => {
  for (const metadata of [{ grid: 'PixelIsArea' }, { horizontalCrs: 3857 }, { verticalCrs: 0 },
    { units: 'meters' }, { dataType: 'float32-be' }, { width: 2 }, { height: 1026 },
    { step: [0, -1] }, { step: [1, 1] }, { origin: [0, 90] }, { step: [30, -0.01] }]) {
    assert.throws(() => fixture({ metadata }));
  }
  for (const value of [NaN, Infinity, -12001, 10001]) assert.throws(() => fixture({ value: () => value }), /source height/);
  const r = fixture();
  assert.throws(() => r.samplePosition([0, 0, NaN]), /nonfinite/);
  assert.throws(() => r.samplePosition([0, 0, 0]), /singular/);
  assert.throws(() => r.solve({ ...ray(r), direction: [NaN, 0, 1] }), /nonfinite/);
  assert.throws(() => r.geographicOrigin({ latitude: Infinity, longitude: 0, height: 1 }), /origin/);
  assert.throws(() => fixture({ blendCells: 4 }), /blend/);
});
