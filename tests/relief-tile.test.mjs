import test from 'node:test';
import assert from 'node:assert/strict';
import { TILE_CELLS, TILE_SIZE, TILE_BYTES, reliefTileAt, encodeReliefTile, decodeReliefTile } from '../engine/terrain/relief-tile.mjs';

const WIDTH = 21600, HEIGHT = 10800;
const close = (actual, expected, epsilon = 1e-8) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
const latAt = gy => 90 - (gy + .5) / HEIGHT * 180;
const lonAt = gx => (gx + .5) / WIDTH * 360 - 180;

function fixture(x, y, source = (gx, gy) => gx / 4 + gy / 8, northPole = 125, southPole = -250) {
  const values = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let row = 0; row < TILE_SIZE; row++) {
    for (let col = 0; col < TILE_SIZE; col++) {
      const gx = ((x * TILE_CELLS + col - 1) % WIDTH + WIDTH) % WIDTH;
      const gy = Math.max(0, Math.min(HEIGHT - 1, y * TILE_CELLS + row - 1));
      values[row * TILE_SIZE + col] = source(gx, gy);
    }
  }
  return { x, y, values, northPole, southPole };
}

const decodeFixture = (...args) => decodeReliefTile(encodeReliefTile(fixture(...args)));

test('fixed binary header snapshot, row-major roundtrip and immutable owned decode', () => {
  assert.equal(TILE_CELLS, 300);
  assert.equal(TILE_SIZE, 302);
  assert.equal(TILE_BYTES, 364848);
  const input = fixture(36, 18);
  const bytes = encodeReliefTile(input);
  assert.equal(bytes.length, TILE_BYTES);
  assert.equal(Buffer.from(bytes.subarray(0, 32)).toString('hex'),
    '41495254494c45310100000024000000120000000000fa4200007ac300000000');
  const view = new DataView(bytes.buffer);
  for (const i of [0, 1, 301, 302, input.values.length - 1]) assert.equal(view.getFloat32(32 + 4 * i, true), input.values[i]);
  const padded = new Uint8Array(TILE_BYTES + 9);
  padded.set(bytes, 5);
  const tile = decodeReliefTile(padded.subarray(5, 5 + TILE_BYTES));
  assert.deepEqual(Object.keys(tile), ['x', 'y', 'key', 'verticalDatum', 'verticalCrs', 'sampleHeight']);
  assert.equal(tile.key, 'relief60/36/18');
  assert.equal(tile.verticalDatum, 'EGM2008');
  assert.equal(tile.verticalCrs, 3855);
  assert.ok(Object.isFrozen(tile));
  const height = tile.sampleHeight(-1, 1);
  input.values.fill(0);
  bytes.fill(0);
  padded.fill(0);
  assert.equal(tile.sampleHeight(-1, 1), height);
});

test('strict addressing, boundary ownership and modulo-before-add longitude wrapping', () => {
  for (const [lat, lon, x, y] of [[90, -180, 0, 0], [-90, 180, 0, 35], [0, 0, 36, 18],
    [85, -175, 1, 1], [0, 179.99, 71, 18], [90, -540, 0, 0]]) {
    const tile = reliefTileAt(lat, lon);
    assert.deepEqual(tile, { x, y, key: `relief60/${x}/${y}` });
    assert.ok(Object.isFrozen(tile));
  }
  for (const lon of [Number.MAX_VALUE, -Number.MAX_VALUE, 1e20, -1e20, 720.25, -1080.25]) {
    assert.deepEqual(reliefTileAt(1, lon), reliefTileAt(1, lon % 360));
  }
  for (const bad of [NaN, Infinity, -Infinity, '0', null, undefined, true, 0n]) {
    assert.throws(() => reliefTileAt(bad, 0), RangeError);
    assert.throws(() => reliefTileAt(0, bad), RangeError);
  }
  for (const bad of [-90.0001, 90.0001]) assert.throws(() => reliefTileAt(bad, 0), RangeError);
});

test('encoder rejects dimensions, indices and nonnumeric/out-of-range elevations before f32 rounding', () => {
  const good = fixture(0, 0);
  for (const x of [-1, 72, .5, '0', NaN]) assert.throws(() => encodeReliefTile({ ...good, x }), RangeError);
  for (const y of [-1, 36, .5, '0', Infinity]) assert.throws(() => encodeReliefTile({ ...good, y }), RangeError);
  for (const values of [null, [], new Float32Array(300 * 300), new Float32Array(TILE_SIZE ** 2 + 1),
    { length: TILE_SIZE ** 2 }, Array.from({ length: TILE_SIZE }, () => new Float32Array(TILE_SIZE))]) {
    assert.throws(() => encodeReliefTile({ ...good, values }), RangeError);
  }
  for (const bad of [NaN, Infinity, -Infinity, -12000.00001, 10000.00001, '1', null, undefined]) {
    for (const pole of ['northPole', 'southPole']) assert.throws(() => encodeReliefTile({ ...good, [pole]: bad }), RangeError);
    const values = Array.from(good.values);
    values[1234] = bad;
    assert.throws(() => encodeReliefTile({ ...good, values }), RangeError);
  }
  const extremes = fixture(1, 1, (gx, gy) => (gx + gy) % 2 ? -12000 : 10000, -12000, 10000);
  assert.doesNotThrow(() => decodeReliefTile(encodeReliefTile(extremes)));
});

test('decoder rejects malformed length, header/implied datum, indices, poles and payload', () => {
  const bytes = encodeReliefTile(fixture(0, 0));
  for (const bad of [null, bytes.buffer, new Uint8Array(0), bytes.subarray(1), new Uint8Array(TILE_BYTES + 1)]) {
    assert.throws(() => decodeReliefTile(bad), RangeError);
  }
  for (const [offset, value] of [[0, 0], [4, 0], [8, 0], [8, 2], [12, 72], [12, 0xffffffff],
    [16, 36], [16, 0xffffffff], [28, 3855], [28, 1]]) {
    const bad = bytes.slice();
    new DataView(bad.buffer).setUint32(offset, value, true);
    assert.throws(() => decodeReliefTile(bad), RangeError);
  }
  for (const offset of [20, 24, 32, 32 + 1234 * 4, TILE_BYTES - 4]) {
    for (const value of [NaN, Infinity, -Infinity, -12001, 10001]) {
      const bad = bytes.slice();
      new DataView(bad.buffer).setFloat32(offset, value, true);
      assert.throws(() => decodeReliefTile(bad), RangeError);
    }
  }
});

test('pixel centers and fractional samples reproduce linear and bilinear surfaces', () => {
  for (const source of [(x, y) => x / 4 + y / 8, (x, y) => (x - 10800) * (y - 5400) / 1024]) {
    const tile = decodeFixture(36, 18, source);
    for (const [gx, gy] of [[10800, 5400], [10800.25, 5400.75], [10923.125, 5512.625], [11099.4, 5699.4]]) {
      close(tile.sampleHeight(latAt(gy), lonAt(gx)), source(gx, gy));
    }
  }
});

test('consistent halos meet at shared longitude, latitude and corner boundaries', () => {
  const source = (x, y) => ((x * 13 + y * 7) % 1000) - 500;
  const west = decodeFixture(35, 18, source), east = decodeFixture(36, 18, source);
  const north = decodeFixture(36, 17, source);
  const southeast = decodeFixture(36, 18, source);
  const gx = 10799.5, gy = 5450.25;
  const expected = (source(10799, 5450) + source(10800, 5450)) * .375
    + (source(10799, 5451) + source(10800, 5451)) * .125;
  close(east.sampleHeight(latAt(gy), 0), expected);
  close(west.sampleHeight(latAt(gy), -1e-10), expected, 1e-6);
  assert.throws(() => west.sampleHeight(latAt(gy), 0), RangeError);
  const latBoundary = (source(10820, 5399) + source(10820, 5400)) / 2;
  close(southeast.sampleHeight(0, lonAt(10820)), latBoundary);
  close(north.sampleHeight(1e-10, lonAt(10820)), latBoundary, 1e-6);
  const corner = (source(10799, 5399) + source(10800, 5399) + source(10799, 5400) + source(10800, 5400)) / 4;
  close(east.sampleHeight(0, lonAt(gx)), corner);
});

test('dateline halos interpolate wrapped columns and equivalent longitudes identically', () => {
  const source = x => x === WIDTH - 1 ? 1000 : x === 0 ? -500 : 0;
  const first = decodeFixture(0, 18, source), last = decodeFixture(71, 18, source);
  for (const lon of [-180, 180, 540, -540]) assert.equal(first.sampleHeight(-1, lon), 250);
  close(last.sampleHeight(-1, 180 - 1e-10), 250, 1e-5);
  assert.throws(() => last.sampleHeight(-1, 180), RangeError);
  for (const lon of [Number.MAX_VALUE, -Number.MAX_VALUE, 1e20, -1e20]) {
    const at = reliefTileAt(-1, lon);
    const tile = decodeFixture(at.x, at.y);
    assert.equal(tile.sampleHeight(-1, lon), tile.sampleHeight(-1, lon % 360));
  }
});

test('polar half-cell caps use clamped edge rows and globally constant exact poles', () => {
  const source = (x, y) => (x % 200) * 2 + (y === 0 ? 100 : -100);
  for (const x of [0, 12, 36, 71]) {
    const north = decodeFixture(x, 0, source, 321, -654);
    const south = decodeFixture(x, 35, source, 321, -654);
    const lon = -180 + x * 5 + 2;
    assert.equal(north.sampleHeight(90, lon), 321);
    assert.equal(south.sampleHeight(-90, lon), -654);
    const gx = (lon + 180) * 60 - .5, ix = Math.floor(gx), fx = gx - ix;
    const row = y => source(ix, y) * (1 - fx) + source(ix + 1, y) * fx;
    close(north.sampleHeight(latAt(-.25), lon), (321 + row(0)) / 2);
    close(south.sampleHeight(latAt(HEIGHT - .75), lon), (-654 + row(HEIGHT - 1)) / 2);
    close(north.sampleHeight(latAt(0), lon), row(0));
    close(south.sampleHeight(latAt(HEIGHT - 1), lon), row(HEIGHT - 1));
  }
});

test('sampling rejects wrong tiles and invalid coordinates, including at poles', () => {
  const tile = decodeFixture(36, 18);
  for (const [lat, lon] of [[1, 1], [-1, -1], [-5, 1], [-1, 5], [90, 0], [-90, 0],
    [NaN, 0], [0, Infinity], ['0', 0], [0, null], [91, 0]]) {
    assert.throws(() => tile.sampleHeight(lat, lon), RangeError);
  }
  assert.throws(() => decodeFixture(0, 0).sampleHeight(90, 0), RangeError);
});
