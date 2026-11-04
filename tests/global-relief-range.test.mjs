import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief, globalReliefHeightRange } from '../engine/terrain/global-relief.mjs';

function fixture(width, height, valueAt) {
  const values = Float32Array.from({ length: width * height }, (_, i) => valueAt(i % width, Math.floor(i / width)));
  return { field: decodeGlobalRelief(encodeGlobalRelief(width, height, values)), values };
}

function checkShape(range, budget = 4096) {
  assert.ok(Object.isFrozen(range));
  assert.deepEqual(Object.keys(range).sort(), ['maximum', 'minimum', 'paddingM', 'scope', 'supportCells']);
  assert.ok(Number.isFinite(range.minimum) && Number.isFinite(range.maximum));
  assert.ok(range.minimum <= range.maximum);
  assert.ok(Number.isFinite(range.paddingM) && range.paddingM > 0);
  assert.ok(Number.isInteger(range.supportCells));
  if (range.scope === 'local-support') assert.ok(range.supportCells > 0 && range.supportCells <= budget);
  else {
    assert.equal(range.scope, 'global-fallback');
    assert.equal(range.supportCells, 0);
  }
}

// Sample the public CPU oracle, including closed edges and pixel-center knots.
// This is regression evidence for the engineering F64 guard, not interval proof.
function checkDense(field, domain, steps = 64) {
  const range = globalReliefHeightRange(field, domain);
  checkShape(range, domain.maxSupportCells ?? 4096);
  const latitudes = new Set([domain.south, domain.north]);
  const longitudes = new Set([domain.west, domain.west + domain.longitudeSpan]);
  for (let i = 0; i <= steps; i++) {
    latitudes.add(domain.south + (domain.north - domain.south) * (i / steps));
    longitudes.add(domain.west + domain.longitudeSpan * (i / steps));
  }
  for (let y = 0; y < field.height; y++) {
    const lat = 90 - (y + 0.5) * 180 / field.height;
    if (lat >= domain.south && lat <= domain.north) latitudes.add(lat);
  }
  for (let x = 0; x < field.width; x++) {
    const center = -180 + (x + 0.5) * 360 / field.width;
    const turn = Math.ceil((domain.west - center) / 360);
    const lon = center + turn * 360;
    if (lon >= domain.west && lon <= domain.west + domain.longitudeSpan) longitudes.add(lon);
  }
  for (const lat of latitudes) for (const lon of longitudes) {
    const value = field.sampleHeight(lat, lon);
    assert.ok(value >= range.minimum && value <= range.maximum,
      `sample ${value} at (${lat}, ${lon}) outside [${range.minimum}, ${range.maximum}] for ${JSON.stringify(domain)}`);
  }
  return range;
}

test('dense closed rectangles enclose asymmetric relief across seams, poles and full turns', () => {
  for (const height of [2, 7, 16, 32]) {
    const { field } = fixture(2 * height, height, (x, y) =>
      ((x * 1741 + y * 7919 + x * y * 397) % 19001) - 11000 + (x % 3) / 8);
    const domains = [
      { south: -90, north: 90, west: -180, longitudeSpan: 360 },
      { south: -71.2, north: 83.7, west: 43.25, longitudeSpan: 360 },
      { south: -40.75, north: 60.125, west: 175.25, longitudeSpan: 14.5 },
      { south: -14.5, north: 12.75, west: -541, longitudeSpan: 8 },
      { south: 87.25, north: 90, west: -47, longitudeSpan: 23 },
      { south: -90, north: -87.25, west: 129, longitudeSpan: 31 },
      { south: 90, north: 90, west: -180, longitudeSpan: 360 },
      { south: -90, north: -90, west: 7.125, longitudeSpan: 0 },
      { south: 12.345, north: 12.345, west: 180, longitudeSpan: 0 },
    ];
    for (const domain of domains) checkDense(field, domain);
  }
});

test('tiny intervals and large legal longitudes retain outward support at grid knots', () => {
  const { field } = fixture(64, 32, (x, y) => ((x + y) % 2 ? 9999.5 : -11999.5));
  const lat = 90 - 15.5 * 180 / 32;
  for (const west of [-1e9, -999999640, -180, -177.1875, 177.1875, 999999640, 1e9]) {
    for (const span of [0, 1e-12, 1e-7]) {
      if (west + span > 1e9) continue;
      checkDense(field, { south: lat - 1e-12, north: lat + 1e-12, west, longitudeSpan: span });
    }
  }
  for (const latitude of [-90, -87.1875, 87.1875, 90]) {
    checkDense(field, { south: latitude, north: latitude, west: -177.1875, longitudeSpan: 1e-12 });
  }
});

test('narrow polar ranges include longitude-independent means outside local texels', () => {
  const width = 32, height = 16;
  const { field, values } = fixture(width, height, (x, y) => {
    if (y === 0) return x >= 14 && x <= 18 ? -1000 : 7000;
    if (y === height - 1) return x >= 14 && x <= 18 ? 2000 : -9000;
    return 100;
  });
  const northMean = values.slice(0, width).reduce((a, b) => a + b, 0) / width;
  const southMean = values.slice(-width).reduce((a, b) => a + b, 0) / width;
  assert.ok(northMean > 5000 && southMean < -5000);
  for (const [south, north, mean, local] of [[89, 90, northMean, -1000], [-90, -89, southMean, 2000]]) {
    const range = checkDense(field, { south, north, west: -1, longitudeSpan: 2 });
    assert.equal(range.scope, 'local-support');
    assert.ok(range.supportCells < width);
    assert.ok(range.minimum <= mean && range.maximum >= mean);
    assert.ok(range.minimum <= local && range.maximum >= local);
    for (const lon of [-1, 0, 1, 179]) assert.equal(field.sampleHeight(north === 90 ? 90 : -90, lon), mean);
  }
});

test('local support is nonvacuous yet conservatively includes unsampled support peaks', () => {
  const { field } = fixture(64, 32, (x, y) => {
    if (x === 0 && y === 0) return 9800;
    if (x === 63 && y === 31) return -11500;
    if (x === 32 && y === 16) return 700;
    return 100;
  });
  const domain = { south: 0, north: 0.01, west: 0, longitudeSpan: 0.01 };
  const range = checkDense(field, domain);
  assert.equal(range.scope, 'local-support');
  assert.ok(range.supportCells < 32);
  assert.ok(range.minimum > 99 && range.maximum < 701, 'remote extrema must not replace local support');
  assert.ok(range.maximum >= 700, 'support peak must remain even outside the clipped rectangle');
  assert.ok(field.sampleHeight(0, 0) < 300, 'fixture distinguishes support extrema from exact extrema');
});

test('forced support cap falls back to global extrema without dropping remote peaks', () => {
  const { field } = fixture(64, 32, (x, y) => x === 0 && y === 0 ? 9999 : x === 63 && y === 31 ? -11999 : 123);
  const domain = { south: -1, north: 1, west: -1, longitudeSpan: 2 };
  const local = checkDense(field, domain);
  assert.equal(local.scope, 'local-support');
  assert.ok(local.minimum > 122 && local.maximum < 124);
  const fallback = checkDense(field, { ...domain, maxSupportCells: 1 });
  assert.equal(fallback.scope, 'global-fallback');
  assert.equal(fallback.supportCells, 0);
  assert.ok(fallback.minimum <= -11999 && fallback.maximum >= 9999);
  const world = checkDense(field, { south: -90, north: 90, west: -180, longitudeSpan: 360 });
  assert.equal(world.scope, 'local-support');
  assert.equal(world.supportCells, 64 * 32);
  assert.equal(fallback.minimum, world.minimum);
  assert.equal(fallback.maximum, world.maximum);
  const exactCap = globalReliefHeightRange(field, { ...domain, maxSupportCells: local.supportCells });
  assert.deepEqual(exactCap, local);
  assert.equal(globalReliefHeightRange(field, { ...domain, maxSupportCells: local.supportCells - 1 }).scope, 'global-fallback');
});

test('geographic inputs and support budgets reject invalid values without coercion', () => {
  const { field } = fixture(8, 4, () => 42);
  const valid = { south: -1, north: 1, west: 0, longitudeSpan: 2 };
  for (const key of ['south', 'north', 'west', 'longitudeSpan']) {
    for (const value of [undefined, null, NaN, Infinity, -Infinity, '0', false, {}, [], 1n]) {
      assert.throws(() => globalReliefHeightRange(field, { ...valid, [key]: value }), `${key}: ${String(value)}`);
    }
  }
  for (const patch of [
    { south: -90.01 }, { north: 90.01 }, { south: 2 }, { north: -2 },
    { longitudeSpan: -Number.MIN_VALUE }, { longitudeSpan: 360.01 },
    { west: -1e9 - 1 }, { west: 1e9 + 1 }, { west: 1e9, longitudeSpan: 1 },
  ]) assert.throws(() => globalReliefHeightRange(field, { ...valid, ...patch }));
  for (const maxSupportCells of [0, -1, 1.5, NaN, Infinity, '4', null, true, 4320 * 2160 + 1]) {
    assert.throws(() => globalReliefHeightRange(field, { ...valid, maxSupportCells }));
  }
  assert.throws(() => globalReliefHeightRange(field));
  assert.throws(() => globalReliefHeightRange(field, null));
});

test('only original decoded global fields are accepted, not clones or borrowed methods', () => {
  const { field } = fixture(8, 4, () => 42);
  const domain = { south: 0, north: 0, west: 0, longitudeSpan: 0 };
  for (const foreign of [null, undefined, {}, { ...field }, Object.freeze({ ...field }), Object.create(field),
    { coverage: 'global', sampleHeight: field.sampleHeight }, field.gpuPacket(6371000)]) {
    assert.throws(() => globalReliefHeightRange(foreign, domain), TypeError);
  }
  assert.equal(checkDense(field, domain).scope, 'local-support');
});
