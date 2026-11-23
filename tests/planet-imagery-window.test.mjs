import test from 'node:test';
import assert from 'node:assert/strict';
import { imageryWindowAt, imageryWindowCovers } from '../engine/world/planet-imagery-window.mjs';
import { imageryTileAt } from '../engine/world/planet-surface-source.mjs';

const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;

test('camera stays in the longitudinal middle half at every column and zoom', () => {
  for (let zoom = 1; zoom <= 7; zoom++) {
    const cols = 2 ** (zoom + 1);
    const step = 360 / cols;
    for (let col = 0; col < cols; col++) {
      for (const fraction of [0, 0.25, 0.499999, 0.5, 0.75, 0.999999]) {
        const longitude = -180 + (col + fraction) * step;
        const window = imageryWindowAt(0, longitude, zoom);
        const offset = mod(longitude - window.bounds.lonMin, 360) / step;
        assert.ok(offset >= 0.5 - 1e-10 && offset <= 1.5 + 1e-10);
        const x0 = mod(Math.floor(col + fraction - 0.5), cols);
        assert.equal(window.key, `imagery-window/${zoom}/${x0}/${2 ** (zoom - 1) - 1}`);
      }
    }
  }
});

test('vertical middle half holds except clamped polar caps at every row and zoom', () => {
  for (let zoom = 1; zoom <= 7; zoom++) {
    const rows = 2 ** zoom;
    const step = 180 / rows;
    for (let row = 0; row < rows; row++) {
      for (const fraction of [0, 0.25, 0.499999, 0.5, 0.75, 1]) {
        const latitude = 90 - (row + fraction) * step;
        const { bounds } = imageryWindowAt(latitude, 0, zoom);
        assert.ok(latitude >= bounds.latMin && latitude <= bounds.latMax);
        const offset = (bounds.latMax - latitude) / step;
        if (latitude > 90 - 0.5 * step) {
          assert.equal(bounds.latMax, 90);
        } else if (latitude <= -90 + 0.5 * step) {
          assert.equal(bounds.latMin, -90);
        } else {
          assert.ok(offset >= 0.5 - 1e-10 && offset <= 1.5 + 1e-10);
        }
      }
    }
  }
});

test('source records, bounds, order and atlas offsets are exact at every zoom', () => {
  for (let zoom = 1; zoom <= 7; zoom++) {
    const rows = 2 ** zoom;
    const cols = 2 * rows;
    const step = 180 / rows;
    for (const [latitude, longitude] of [[90, -180], [-90, 180], [20, 30], [0, 0]]) {
      const window = imageryWindowAt(latitude, longitude, zoom);
      const [, z, x, y] = window.key.split('/').map(Number);
      assert.equal(z, zoom);
      assert.equal(window.zoom, zoom);
      assert.equal(window.width, 1024);
      assert.equal(window.height, 1024);
      assert.equal(window.tiles.length, 4);
      assert.deepEqual(window.bounds, {
        latMin: 90 - (y + 2) * step, latMax: 90 - y * step,
        lonMin: -180 + x * step, lonMax: -180 + (x + 2) * step,
      });
      for (let index = 0; index < 4; index++) {
        const dx = index % 2;
        const dy = Math.floor(index / 2);
        const sx = (x + dx) % cols;
        const sy = y + dy;
        const tile = {
          zoom, x: sx, y: sy, key: `imagery/${zoom}/${sx}/${sy}`,
          bounds: { latMin: 90 - (sy + 1) * step, latMax: 90 - sy * step,
            lonMin: -180 + sx * step, lonMax: -180 + (sx + 1) * step },
        };
        assert.deepEqual(window.tiles[index], { tile, offsetX: dx * 512, offsetY: dy * 512 });
        assert.deepEqual(tile, imageryTileAt(90 - (sy + 0.5) * step,
          -180 + (sx + 0.5) * step, zoom));
      }
    }
  }
});

test('dateline windows have canonical wrap keys and contiguous unwrapped bounds', () => {
  for (let zoom = 1; zoom <= 7; zoom++) {
    const expected = imageryWindowAt(0, -180, zoom);
    const step = 180 / 2 ** zoom;
    for (const longitude of [-900, -540, -180, 180, 540, 900]) {
      assert.deepEqual(imageryWindowAt(0, longitude, zoom), expected);
    }
    for (const longitude of [-179.999, 179.999]) {
      assert.equal(imageryWindowAt(0, longitude, zoom).key, expected.key);
    }
    assert.equal(expected.bounds.lonMin, 180 - step);
    assert.equal(expected.bounds.lonMax, 180 + step);
    assert.ok(expected.bounds.lonMax <= 270);
    assert.equal(expected.tiles[0].tile.bounds.lonMax, 180);
    assert.equal(expected.tiles[1].tile.bounds.lonMin, -180);
    assert.deepEqual(imageryWindowAt(30, 390, zoom), imageryWindowAt(30, 30, zoom));
    for (const longitude of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
      assert.deepEqual(imageryWindowAt(0, longitude, zoom),
        imageryWindowAt(0, longitude % 360, zoom));
    }
  }
});

test('both poles retain complete two-row coverage without invalid source rows', () => {
  for (let zoom = 1; zoom <= 7; zoom++) {
    const rows = 2 ** zoom;
    const north = imageryWindowAt(90, 0, zoom);
    const south = imageryWindowAt(-90, 0, zoom);
    assert.equal(north.bounds.latMax, 90);
    assert.equal(south.bounds.latMin, -90);
    assert.deepEqual(north.tiles.map(({ tile }) => tile.y), [0, 0, 1, 1]);
    assert.deepEqual(south.tiles.map(({ tile }) => tile.y), [rows - 2, rows - 2, rows - 1, rows - 1]);
  }
});

test('rejects malformed coordinates and unsupported zooms without coercion', () => {
  const invalid = [NaN, Infinity, -Infinity, '0', null, undefined, {}, [], true, 1n];
  for (const value of invalid) {
    assert.throws(() => imageryWindowAt(value, 0, 1), TypeError);
    assert.throws(() => imageryWindowAt(0, value, 1), TypeError);
    assert.throws(() => imageryWindowAt(0, 0, value), TypeError);
  }
  for (const latitude of [-90.00001, 90.00001, Number.MAX_VALUE]) {
    assert.throws(() => imageryWindowAt(latitude, 0, 1), RangeError);
  }
  for (const zoom of [-1, 0, 0.5, 1.5, 7.1, 8, Number.MAX_VALUE]) {
    assert.throws(() => imageryWindowAt(0, 0, zoom), RangeError);
  }
  assert.throws(() => imageryWindowAt(0, 0), TypeError);
});

test('the entire plan and all nested source records are immutable', () => {
  const window = imageryWindowAt(0, 180, 7);
  function checkFrozen(value) {
    if (value === null || typeof value !== 'object') return;
    assert.ok(Object.isFrozen(value));
    for (const child of Object.values(value)) checkFrozen(child);
  }
  checkFrozen(window);
  assert.throws(() => { window.key = 'other'; }, TypeError);
  assert.throws(() => { window.bounds.lonMax = 0; }, TypeError);
  assert.throws(() => { window.tiles.push(window.tiles[0]); }, TypeError);
  assert.throws(() => { window.tiles[0].offsetX = 512; }, TypeError);
  assert.throws(() => { window.tiles[0].tile.x = 0; }, TypeError);
  assert.throws(() => { window.tiles[0].tile.bounds.lonMin = 0; }, TypeError);
  assert.deepEqual(window, imageryWindowAt(0, 180, 7));
});

test('spatial hysteresis retains prior only with coverage and same LOD; wrap-safe leave', () => {
  const step = 180 / 128;
  const boundary = -180 + (128 + 0.5) * step;
  const west = imageryWindowAt(23, boundary - 1e-4, 7);
  const eastPoseLon = boundary + 1e-4;
  assert.notEqual(imageryWindowAt(23, eastPoseLon, 7).key, west.key);
  assert.equal(imageryWindowAt(23, eastPoseLon, 7, west), west);
  assert.ok(imageryWindowCovers(west.bounds, 23, eastPoseLon));

  const outsideLon = west.bounds.lonMax + 1e-4;
  assert.equal(
    imageryWindowAt(23, outsideLon, 7, west).key,
    imageryWindowAt(23, outsideLon, 7).key,
  );
  assert.notEqual(imageryWindowAt(23, outsideLon, 7, west), west);
  assert.notEqual(imageryWindowAt(23, eastPoseLon, 6, west).key, west.key);

  const dateline = imageryWindowAt(0, 179.999, 7);
  assert.equal(imageryWindowAt(0, -179.999, 7, dateline), dateline);
  assert.ok(imageryWindowCovers(dateline.bounds, 0, -179.999));
  assert.equal(imageryWindowAt(0, 540 - 0.001, 7, dateline), dateline);
});
