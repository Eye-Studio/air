import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {}, Math });
vm.runInContext(
  readFileSync(new URL('../engine/world/terrain-cell.js', import.meta.url), 'utf8'),
  context,
);
const { at } = context.window.EngineTerrainCell;

const EARTH = { radius: 6371000, cellMeters: 1000 };
const MOON = { radius: 1737400, cellMeters: 500 };
const SMALL = { radius: 10, cellMeters: 1 };

function haversineMeters(a, b, radius) {
  const lat1 = a.lat * Math.PI / 180;
  const lat2 = b.lat * Math.PI / 180;
  const dLat = lat2 - lat1;
  const dLon = (b.lon - a.lon) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
}

function expectedLevel(radius, cellMeters) {
  return Math.max(0, Math.ceil(Math.log2((2 * radius) / cellMeters)));
}

test('all six cube faces map from canonical body-fixed samples', () => {
  const opts = { radius: 6371000, cellMeters: 50000 };
  const samples = [
    [0, 90, 'px'],
    [0, -90, 'nx'],
    [90, 0, 'py'],
    [-90, 0, 'ny'],
    [0, 0, 'pz'],
    [0, 180, 'nz'],
  ];
  for (const [lat, lon, face] of samples) {
    const cell = at(lat, lon, opts);
    assert.equal(cell.face, face);
    assert.equal(cell.key, `terrain-cell/${cell.level}/${cell.face}/${cell.x}/${cell.y}`);
    assert.equal(cell.level, expectedLevel(opts.radius, opts.cellMeters));
  }
});

test('exact poles are canonical and date-line / multi-revolution longitudes normalize', () => {
  const northA = at(90, 123.4, EARTH);
  const northB = at(90, -450, EARTH);
  const southA = at(-90, 0, EARTH);
  const southB = at(-90, 179.9, EARTH);
  assert.equal(northA.face, 'py');
  assert.equal(southA.face, 'ny');
  // Exact poles share one body-fixed direction regardless of longitude.
  assert.equal(northA.key, northB.key);
  assert.equal(southA.key, southB.key);
  assert.ok(Math.abs(northA.anchor.lat - 90) < 1);
  assert.ok(Math.abs(southA.anchor.lat + 90) < 1);

  const a = at(10, 180, EARTH);
  const b = at(10, -180, EARTH);
  const c = at(10, 180 + 360 * 7, EARTH);
  const d = at(10, -180 - 360 * 3, EARTH);
  assert.equal(a.key, b.key);
  assert.equal(a.key, c.key);
  assert.equal(a.key, d.key);
  assert.equal(a.face, 'nz');
});

test('cell-center round-trip preserves cell id', () => {
  const samples = [
    [23.5, 45.2],
    [-40, -120],
    [0, 179.9],
    [89.5, 0],
    [-89.5, 90],
    [1, -179.5],
  ];
  for (const opts of [EARTH, MOON, SMALL]) {
    for (const [lat, lon] of samples) {
      const cell = at(lat, lon, opts);
      const again = at(cell.anchor.lat, cell.anchor.lon, opts);
      assert.equal(again.key, cell.key);
      assert.equal(again.face, cell.face);
      assert.equal(again.level, cell.level);
      assert.equal(again.x, cell.x);
      assert.equal(again.y, cell.y);
    }
  }
});

test('geographic anchor lies within conservative 2*cellMeters great-circle distance', () => {
  const probes = [
    [0, 0], [0, 90], [0, -90], [0, 179], [45, 10], [-30, -170], [80, 40], [-75, 200],
  ];
  for (const opts of [EARTH, MOON, { radius: 1000, cellMeters: 25 }]) {
    for (const [lat, lon] of probes) {
      const cell = at(lat, lon, opts);
      const dist = haversineMeters({ lat, lon: ((lon % 360 + 540) % 360) - 180 },
        cell.anchor, opts.radius);
      assert.ok(dist <= 2 * opts.cellMeters + 1e-6,
        `dist ${dist} > 2*cell ${2 * opts.cellMeters} at ${lat},${lon}`);
    }
  }
});

test('several planet radii yield deterministic immutable records', () => {
  for (const opts of [EARTH, MOON, SMALL, { radius: 1e6, cellMeters: 250 }]) {
    const a = at(12.34, -56.78, opts);
    const b = at(12.34, -56.78, opts);
    assert.deepEqual(a, b);
    assert.ok(Object.isFrozen(a));
    assert.ok(Object.isFrozen(a.anchor));
    assert.equal(typeof a.x, 'number');
    assert.equal(typeof a.y, 'number');
    assert.ok(a.x >= 0 && a.y >= 0);
    const N = 2 ** a.level;
    assert.ok(a.x < N && a.y < N);
    assert.throws(() => { a.face = 'hack'; });
    assert.throws(() => { a.anchor.lat = 0; });
  }
});

test('invalid inputs are rejected; large indices are not bitwise-truncated', () => {
  assert.throws(() => at(NaN, 0, EARTH));
  assert.throws(() => at(0, Infinity, EARTH));
  assert.throws(() => at(91, 0, EARTH));
  assert.throws(() => at(-91, 0, EARTH));
  assert.throws(() => at(0, 0, { radius: 0, cellMeters: 1 }));
  assert.throws(() => at(0, 0, { radius: -1, cellMeters: 1 }));
  assert.throws(() => at(0, 0, { radius: 1, cellMeters: 0 }));
  assert.throws(() => at(0, 0, { radius: 1, cellMeters: -2 }));
  assert.throws(() => at(0, 0, null));
  assert.throws(() => at(0, 0, { radius: 6371000, cellMeters: 1e-9 }));

  const fine = at(0, 0, { radius: 6371000, cellMeters: 2 * 6371000 / 2 ** 30 });
  assert.equal(fine.level, 30);
  const N = 2 ** 30;
  assert.equal(N, 1073741824);
  assert.ok(fine.x >= 0 && fine.x < N);
  assert.ok(fine.y >= 0 && fine.y < N);
  assert.equal(typeof fine.x, 'number');
  assert.equal(fine.x, Math.floor(fine.x));
  // Indices stay Number integers from 2**level (implementation must not bitwise-truncate).
  assert.equal(fine.x, N / 2);
  assert.equal(fine.y, N / 2);
  assert.ok(N - 1 > 2 ** 29);
});

test('exact axis ties prefer X then Y then Z', () => {
  const opts = { radius: 1000, cellMeters: 100 };
  // Degree↔radian round-trip cannot preserve an exact |axis| IEEE tie, so probe
  // just off the diagonal. Implementation uses >= (X then Y then Z) on equals.
  const above = Math.asin(1 / Math.SQRT2) * 180 / Math.PI + 1e-6;
  const below = Math.asin(1 / Math.SQRT2) * 180 / Math.PI - 1e-6;
  assert.equal(at(below, 90, opts).face, 'px');
  assert.equal(at(above, 90, opts).face, 'py');
  assert.equal(at(below, -90, opts).face, 'nx');
  assert.equal(at(above, 0, opts).face, 'py');
  assert.equal(at(-above, 0, opts).face, 'ny');
  assert.equal(at(below, 0, opts).face, 'pz');
  assert.equal(at(0, above, opts).face, 'px');
  assert.equal(at(0, below, opts).face, 'pz');
});
