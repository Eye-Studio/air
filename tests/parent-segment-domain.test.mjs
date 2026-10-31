import test from 'node:test';
import assert from 'node:assert/strict';
import { boundParentSegment } from '../tools/candidates/parent-segment-domain.mjs';
const R = 6371000, DEG = 180 / Math.PI;
const point = (lat, lon, h = 350) => {
  lat /= DEG; lon /= DEG;
  return [(R + h) * Math.cos(lat) * Math.sin(lon), (R + h) * Math.sin(lat),
    (R + h) * Math.cos(lat) * Math.cos(lon)];
};
const input = { radius: R, west: -5, north: 30, positionErrorMetres: 2 };

test('curved segment enclosure contains dense positions including latitude extremum', () => {
  const cases = [[21, -3, 29, 3], [27, -3, 27, 3], [24, 3, 25, -3], [25, 1, 25, 1]];
  for (const [la, lo, lb, lob] of cases) {
    const start = point(la, lo), end = point(lb, lob, 900);
    const result = boundParentSegment({ ...input, start, end });
    assert.ok(result);
    for (let i = 0; i <= 1000; i++) {
      const p = start.map((v, j) => v + (end[j] - v) * i / 1000);
      const h = Math.hypot(...p) - R;
      const lat = Math.atan2(p[1], Math.hypot(p[0], p[2])) * DEG;
      const lon = Math.atan2(p[0], p[2]) * DEG;
      assert.ok(h >= result.minAltitude && h <= result.maxAltitude);
      assert.ok(lat >= result.minLatitude && lat <= result.maxLatitude);
      assert.ok(lon >= result.minLongitude && lon <= result.maxLongitude);
      const x = (lon - input.west) * 60 + 0.5, y = (input.north - lat) * 60 + 0.5;
      assert.ok(Math.floor(x) >= result.cells.minX && Math.floor(x) < result.cells.maxX);
      assert.ok(Math.floor(y) >= result.cells.minY && Math.floor(y) < result.cells.maxY);
    }
  }
});

test('rejects parent blend boundaries, antipodal/polar paths, and uncertainty crossing core', () => {
  for (const [start, end] of [[point(25, -4.5), point(25, 0)],
    [point(25, 0), point(30, 0)], [point(89, 0), point(89, 180)],
    [point(25, 0), point(-25, 180)]]) {
    assert.equal(boundParentSegment({ ...input, start, end }), null);
  }
  const p = point(25, -4.49999);
  assert.equal(boundParentSegment({ ...input, start: p, end: p }), null);
});

test('support sphere excludes whole segment, not just endpoints', () => {
  const start = point(25, -1), end = point(25, 1);
  const center = start.map((v, i) => (v + end[i]) / 2);
  assert.equal(boundParentSegment({ ...input, start, end,
    excludedBall: { center, radius: 1 } }), null);
  assert.ok(boundParentSegment({ ...input, start, end,
    excludedBall: { center: center.map((v, i) => v + (i === 1 ? 1000 : 0)), radius: 10 } }));
});

test('dateline continuity within a tile and malformed input fail closed', () => {
  const result = boundParentSegment({ ...input, west: 175, start: point(25, 178), end: point(25, -178) });
  assert.ok(result && result.minLongitude < 178 && result.maxLongitude > 182);
  for (const bad of [NaN, Infinity, -1, undefined]) {
    assert.throws(() => boundParentSegment({ ...input, start: point(25, 0), end: point(25, 1), positionErrorMetres: bad }));
  }
  assert.throws(() => boundParentSegment({ ...input, start: [NaN, 1, 2], end: point(25, 1) }));
});

test('uncertainty ball witnesses remain enclosed near latitude extrema and dateline', () => {
  for (const west of [-5, 175]) {
    const start = point(27, west + 2), end = point(27, west + 8);
    const result = boundParentSegment({ ...input, west, start, end });
    assert.ok(result);
    for (let i = 0; i <= 100; i++) for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
      const p = start.map((v, j) => v + (end[j] - v) * i / 100 + (axis === j ? sign * 2 : 0));
      const altitude = Math.hypot(...p) - R;
      const latitude = Math.atan2(p[1], Math.hypot(p[0], p[2])) * DEG;
      let longitude = Math.atan2(p[0], p[2]) * DEG;
      if (longitude < west) longitude += 360;
      assert.ok(altitude >= result.minAltitude && altitude <= result.maxAltitude);
      assert.ok(latitude >= result.minLatitude && latitude <= result.maxLatitude);
      assert.ok(longitude >= result.minLongitude && longitude <= result.maxLongitude);
    }
  }
});

test('distant large support ball contributes to arithmetic uncertainty', () => {
  const start = point(25, 1);
  assert.equal(boundParentSegment({ ...input, start, end: start, positionErrorMetres: 0,
    excludedBall: { center: start.map((v, i) => v - (i === 0 ? 1e12 : 0)), radius: 1e12 - 0.01 } }), null);
  assert.equal(boundParentSegment({ ...input, start, end: start,
    excludedBall: { center: start.map((v, i) => v + (i === 0 ? 4 : 0)), radius: 2 } }), null);
});
