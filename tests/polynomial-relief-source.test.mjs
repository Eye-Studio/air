import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';
import { evaluateBernsteinPatch } from '../engine/terrain/bernstein-patch.mjs';
import { createPolynomialReliefFragmentMesh } from '../engine/terrain/polynomial-relief-fragment-mesh.mjs';

const radius = 6371000;
function fixture(blendCells = 2.5) {
  const global = decodeGlobalRelief(encodeGlobalRelief(12, 6, Float32Array.from({ length: 72 }, (_, i) => i * 2 - 40)));
  const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 100 + i * 3 + 20 * Math.sin(i), true);
  const field = createPointHeightField(bytes, { width: 9, height: 9, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [179.9, 40], step: [.02, -.02] }, { blendCells });
  const relief = createPointRelief(global, field, { radius });
  return { relief, snapshot: snapshotMeshReliefSource(relief, { radius }) };
}
function verify(source, relief, domain) {
  const result = source.partition(domain);
  let area = 0, checks = 0;
  for (const f of result.fragments) {
    const r = f.rectangle;
    assert.equal(source.getKnots(r).longitude.length, 2);
    assert.equal(source.getKnots(r).latitude.length, 2);
    assert.equal(f.interpolation.heightErrorMeters, f.interpolation.idealHeightErrorMeters + f.interpolation.sourceNumeric.allowanceMeters);
    assert.ok(f.interpolation.heightErrorMeters >= f.interpolation.idealHeightErrorMeters);
    assert.equal(f.interpolation.sourceNumeric.arithmeticCertified, false);
    area += (r.east - r.west) * (r.north - r.south);
    for (let y = 0; y <= 4; y++) for (let x = 0; x <= 4; x++) {
      const u = x / 4, v = y / 4, lat = r.north + (r.south - r.north) * v, lon = r.west + (r.east - r.west) * u;
      const expected = relief.sampleHeight(lat, lon), actual = evaluateBernsteinPatch(f.patch, u, v);
      assert.ok(Number.isFinite(actual) && Math.abs(expected - actual) < 1e-7, `${lat}/${lon}: ${expected} != ${actual}`);
      checks++;
    }
  }
  assert.ok(Math.abs(area - (domain.east - domain.west) * (domain.north - domain.south)) < 1e-12);
  assert.ok(checks > 100);
  assert.equal(result.gpuAdmitted, false); assert.equal(result.arithmeticCertified, false);
  return result;
}
test('automatic point cells, fractional fades and support boundaries preserve the complete scalar field', () => {
  const f = fixture(), source = preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'source-v1' });
  const r = verify(source, f.relief, { west: 179.89, east: 180.07, south: 39.83, north: 40.01 });
  assert.ok(r.knots.longitude.includes(179.9 + .02 * 2.5));
  assert.ok(r.knots.latitude.includes(40 - .02 * 2.5));
  assert.throws(() => source.patch(r.rectangle), /knots/);
});
test('equivalent dateline-unwrapped requests retain all active data', () => {
  const f = fixture(2), source = preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'wrap-v1' });
  verify(source, f.relief, { west: -180.11, east: -179.93, south: 39.83, north: 40.01 });
});
test('source snapshot is owned and budget failure cannot publish a partial partition', () => {
  const f = fixture(), source = preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'owned', maxFragments: 1 });
  const expected = source.sampleHeight(39.9, 179.95);
  f.snapshot.source.field.bytes.fill(0);
  assert.equal(source.sampleHeight(39.9, 179.95), expected);
  assert.throws(() => source.partition({ west: 179.89, east: 180.07, south: 39.83, north: 40.01 }), /fragment budget/);
  assert.ok(source.partition({ west: 170, east: 170.01, south: 30, north: 30.01 }).fragments.length === 1);
});
test('unsupported camera trees, malformed queries and invalid work limits reject explicitly', () => {
  const f = fixture();
  assert.throws(() => preparePolynomialReliefSource({ snapshot: { ...f.snapshot, source: { kind: 'point-camera' } }, generation: 'v1' }), /Unsupported/);
  for (const patch of [{ generation: '' }, { maxFragments: 0 }, { maxKnots: 3 }])
    assert.throws(() => preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'v1', ...patch }));
  const source = preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'v1' });
  for (const r of [{ west: 0, east: 6, south: 20, north: 21 }, { west: 0, east: 1, south: 85, north: 86 },
    { west: 0, east: 1, south: NaN, north: 1 }]) assert.throws(() => source.partition(r));
});
test('fragment mesh consumes source identity and numeric allowance at unchanged target', () => {
  const f = fixture(), source = preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'mesh-source' });
  const [fragment] = source.partition({ west: 170, east: 170.001, south: 30, north: 30.001 }).fragments;
  const mesh = createPolynomialReliefFragmentMesh(fragment, { positionErrorMeters: .005, radius: 1, generation: 'wrong' });
  assert.equal(mesh.generation, source.generation); assert.equal(mesh.radius, source.radius);
  assert.equal(mesh.sourceHeightAllowanceMeters, fragment.interpolation.sourceNumeric.allowanceMeters);
  assert.ok(mesh.boundedPositionErrorMeters <= .005);
  assert.equal(mesh.gpuAdmitted, false);
});
test('fragment mesh normalizes the entire valid unwrapped domain without reversing seams', () => {
  const f = fixture(), source = preparePolynomialReliefSource({ snapshot: f.snapshot, generation: 'mesh-wrap' });
  for (const west of [535, -535, 179.9995]) {
    const r = { west, east: west + .001, south: 30, north: 30.001 };
    const partition = source.partition(r);
    for (const fragment of partition.fragments) {
      const mesh = createPolynomialReliefFragmentMesh(fragment, { positionErrorMeters: .005 });
      assert.deepEqual(mesh.sourceDomain, fragment.rectangle);
      assert.ok(Number.isInteger(mesh.longitudeShiftDegrees / 360));
      assert.ok(mesh.boundedPositionErrorMeters <= .005);
    }
  }
});
