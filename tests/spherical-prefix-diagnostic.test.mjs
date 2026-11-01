import test from 'node:test';
import assert from 'node:assert/strict';
import { createSphericalPrefixDiagnostic as create } from '../engine/terrain/spherical-prefix-diagnostic.mjs';
const RAD = Math.PI / 180;
const point = (r, lat, lon) => ({ x: r * Math.cos(lat * RAD) * Math.sin(lon * RAD),
  y: r * Math.sin(lat * RAD), z: r * Math.cos(lat * RAD) * Math.cos(lon * RAD) });
const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
function fixture() {
  return { radius: 1000, generation: 'field-1', rectangle: { x0: 0, y0: 0, x1: 4, y1: 4 },
    grid: { horizontalCrs: 4326, verticalCrs: 3855, grid: 'PixelIsPoint', width: 5, height: 5,
      origin: [-2, 2], step: [1, -1], samples: new Float64Array(25) } };
}

test('flat radial field qualifies a strict inward bracket and scales nonunit ray parameters', () => {
  const f = fixture(), d = create(f);
  for (const speed of [.25, 1, 4]) {
    const r = d.assess({ origin: { x: 0, y: 0, z: 1010 }, direction: { x: 0, y: 0, z: -speed },
      tMax: 20 / speed, positionErrorMeters: .1 });
    assert.equal(r.idealQualified, true); assert.equal(r.runtimeAdmission, false);
    assert.equal(r.startField, 10); assert.equal(r.endField, -10);
    assert.ok(r.rootDistanceBoundMeters >= .1 && r.rootDistanceBoundMeters < .100001);
    assert.ok(Math.abs(r.rootParameterBound * speed - r.rootDistanceBoundMeters) < 1e-12);
  }
});

test('latitude can leave the domain between two inside endpoints', () => {
  const f = fixture(); f.grid.height = 13; f.grid.samples = new Float64Array(65);
  f.grid.origin = [-2, 44.992]; f.grid.step = [1, -.001]; f.rectangle.y1 = 12;
  const start = point(1000.3, 44.99, -1), end = point(999.7, 44.99, 1);
  const r = create(f).assess({ origin: start, direction: subtract(end, start), tMax: 1 });
  assert.equal(r.idealQualified, false); assert.equal(r.reason, 'outside-latitude-prefix');
  assert.ok(r.maxLatitude > 44.992 * RAD);
});

test('longitude domains unwrap across the antimeridian without admitting a different wedge', () => {
  const f = fixture(); f.grid.origin[0] = 179; f.grid.step[0] = .5;
  const d = create(f), start = point(1010, 0, 180.1), end = point(990, 0, 180.1);
  assert.equal(d.assess({ origin: start, direction: subtract(end, start), tMax: 1 }).idealQualified, true);
  const outside = point(1010, 0, 0);
  assert.equal(d.assess({ origin: outside, direction: { x: 0, y: 0, z: -1 }, tMax: 20 }).reason, 'outside-longitude-prefix');
});

test('no strict bracket or a prefix turning outward never qualifies', () => {
  const d = create(fixture()), origin = { x: 0, y: 0, z: 1010 }, direction = { x: 0, y: 0, z: -1 };
  for (const tMax of [5, 10]) assert.equal(d.assess({ origin, direction, tMax }).reason, 'no-strict-sign-bracket');
  assert.equal(d.assess({ origin, direction, tMax: 2020 }).reason, 'not-wholly-inward');
  assert.equal(d.assess({ origin, direction: { x: 0, y: 0, z: 0 }, tMax: 1 }).reason, 'arithmetic-range');
});

test('hidden interior source slope blocks grazing admission even when ray endpoint heights are flat', () => {
  const f = fixture(); f.grid.samples[6] = 100000;
  const start = point(1010, 0, -.5), end = point(990, 0, .5);
  const r = create(f).assess({ origin: start, direction: subtract(end, start), tMax: 1 });
  assert.equal(r.idealQualified, false); assert.equal(r.reason, 'no-decreasing-margin');
});

test('owned field and bounds do not change after caller mutation; invalid rays reject', () => {
  const f = fixture(), d = create(f), args = { origin: { x: 0, y: 0, z: 1010 }, direction: { x: 0, y: 0, z: -1 }, tMax: 20 };
  const before = d.assess(args); f.grid.samples.fill(100); f.grid.origin[0] = 40; f.rectangle.x0 = 3;
  assert.deepEqual(d.assess(args), before); assert.ok(Object.isFrozen(d) && Object.isFrozen(before));
  for (const extra of [{ tMax: 0 }, { tMin: -1 }, { positionErrorMeters: -1 }, { direction: { x: NaN, y: 0, z: -1 } }]) {
    assert.throws(() => d.assess({ ...args, ...extra }), /Finite/);
  }
  assert.throws(() => create({ ...fixture(), generation: '' }), /generation/);
});

test('positional correspondence includes angular height error, not just radial displacement', () => {
  const f = fixture();
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) f.grid.samples[y * 5 + x] = 1000 * (x - 2) * RAD;
  const result = create(f).assess({ origin: { x: 0, y: 0, z: 1050 },
    direction: { x: 0, y: 0, z: -1 }, tMax: 100, positionErrorMeters: .1 });
  assert.equal(result.idealQualified, true);
  assert.ok(result.fieldResidualBoundMeters > .2 && result.fieldResidualBoundMeters < .22);
  assert.ok(result.rootDistanceBoundMeters >= result.fieldResidualBoundMeters);
});
