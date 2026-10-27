import test from 'node:test';
import assert from 'node:assert/strict';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';

const BOUNDS = Object.freeze({ latMin: 0, latMax: 10, lonMin: 0, lonMax: 10 });

test('browser ClampedArray input and adjacent detail edges do not introduce parent grid lines', () => {
  const parent = solid(2, 2, 0, 0, 0);
  parent.data = new Uint8ClampedArray(parent.data);
  const west = solid(512, 512, 255, 255, 255);
  west.bounds.lonMax = 5;
  const east = solid(512, 512, 255, 255, 255);
  east.bounds.lonMin = 5;
  const out = composeGeographicImagery({ width: 4, height: 2,
    bounds: { latMin: 4, latMax: 6, lonMin: 4.99, lonMax: 5.01 },
    parents: [parent], details: [west, east] });
  for (let i = 0; i < out.length; i++) assert.equal(out[i], 255);
});

function solid(width, height, r, g, b, a = 255) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  }
  return { width, height, bounds: { ...BOUNDS }, data };
}

function pixel(buf, width, x, y) {
  const i = (y * width + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

test('50% linear detail over parent encodes to 188, not 128', () => {
  const parent = solid(2, 2, 0, 0, 0, 255);
  const detail = solid(2, 2, 255, 255, 255, 128);
  const out = composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS },
    parents: [parent], details: [detail], edgeFeatherTexels: 0,
  });
  assert.ok(out instanceof Uint8ClampedArray);
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    assert.deepEqual(pixel(out, 2, x, y), [188, 188, 188, 255]);
  }
});

test('coarse pyramid layer is not mistaken for a same-level edge neighbor', () => {
  const parent = solid(2, 2, 0, 0, 0), coarse = solid(512, 512, 80, 80, 80);
  const fine = solid(512, 512, 255, 255, 255);
  fine.bounds = { latMin: 4, latMax: 6, lonMin: 4, lonMax: 6 };
  const out = composeGeographicImagery({ width: 1, height: 1,
    bounds: { latMin: 4.9, latMax: 5.1, lonMin: 4, lonMax: 4.002 },
    parents: [parent], details: [coarse, fine] });
  assert.ok(out[0] >= 80 && out[0] <= 82, `fine edge must fade over coarse parent, got${out[0]}`);
  assert.equal(out[3], 255);
});

test('detail nodata alpha preserves opaque parent', () => {
  const parent = solid(2, 2, 40, 80, 120, 255);
  const detail = solid(2, 2, 255, 0, 0, 0);
  const out = composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS },
    parents: [parent], details: [detail], edgeFeatherTexels: 0,
  });
  for (const [x, y] of [[0, 0], [1, 1]]) {
    assert.deepEqual(pixel(out, 2, x, y), [40, 80, 120, 255]);
  }
});

test('asymmetric B/G/R preserved and row0 is north', () => {
  const data = new Uint8Array(2 * 2 * 4);
  // North row (y=0): red-ish; south row (y=1): blue-ish; channels distinct.
  data.set([200, 10, 30, 255, 200, 10, 30, 255], 0);
  data.set([5, 60, 220, 255, 5, 60, 220, 255], 8);
  const parent = { width: 2, height: 2, bounds: { ...BOUNDS }, data };
  const out = composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS }, parents: [parent], details: [],
  });
  assert.deepEqual(pixel(out, 2, 0, 0), [200, 10, 30, 255]);
  assert.deepEqual(pixel(out, 2, 1, 0), [200, 10, 30, 255]);
  assert.deepEqual(pixel(out, 2, 0, 1), [5, 60, 220, 255]);
  assert.deepEqual(pixel(out, 2, 1, 1), [5, 60, 220, 255]);
});

test('detail only inside its bounds; outside keeps parent (no floating geometry)', () => {
  const parent = solid(4, 4, 10, 20, 30, 255);
  const detailData = new Uint8Array(2 * 2 * 4).fill(255);
  for (let i = 3; i < detailData.length; i += 4) detailData[i] = 255;
  // Force opaque white
  for (let i = 0; i < detailData.length; i += 4) {
    detailData[i] = 255; detailData[i + 1] = 255; detailData[i + 2] = 255; detailData[i + 3] = 255;
  }
  const detail = {
    width: 2, height: 2,
    bounds: { latMin: 5, latMax: 10, lonMin: 0, lonMax: 5 },
    data: detailData,
  };
  const out = composeGeographicImagery({
    width: 4, height: 4, bounds: { ...BOUNDS },
    parents: [parent], details: [detail], edgeFeatherTexels: 0,
  });
  // North-west texel center ~ lat 8.75 lon 1.25 → inside detail → white
  assert.deepEqual(pixel(out, 4, 0, 0), [255, 255, 255, 255]);
  // South-east texel center ~ lat 1.25 lon 8.75 → outside detail → parent
  assert.deepEqual(pixel(out, 4, 3, 3), [10, 20, 30, 255]);
});

test('dateline unwrap samples parent across antimeridian', () => {
  const bounds = { latMin: -5, latMax: 5, lonMin: 170, lonMax: 190 };
  const data = new Uint8Array(2 * 1 * 4);
  data.set([255, 0, 0, 255], 0); // west of dateline
  data.set([0, 0, 255, 255], 4); // east of dateline (lon>180 unwrapped)
  const parent = { width: 2, height: 1, bounds, data };
  const out = composeGeographicImagery({
    width: 2, height: 1, bounds, parents: [parent], details: [],
  });
  assert.deepEqual(pixel(out, 2, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(pixel(out, 2, 1, 0), [0, 0, 255, 255]);
  // Target lon expressed wrapped (-170 is east side of 170..190 unwrap)
  const wrappedTarget = { latMin: -5, latMax: 5, lonMin: 170, lonMax: 190 };
  const out2 = composeGeographicImagery({
    width: 2, height: 1, bounds: wrappedTarget, parents: [parent], details: [],
  });
  assert.deepEqual(pixel(out2, 2, 1, 0), [0, 0, 255, 255]);
});

test('missing parent or transparent parent coverage rejects', () => {
  const parent = solid(2, 2, 1, 2, 3, 255);
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2,
    bounds: { latMin: 0, latMax: 10, lonMin: 20, lonMax: 30 },
    parents: [parent], details: [],
  }), /parent/i);
  const clear = solid(2, 2, 1, 2, 3, 0);
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS }, parents: [clear], details: [],
  }), /coverage|opaque|parent/i);
});

test('inputs are not mutated', () => {
  const parent = solid(2, 2, 9, 8, 7, 255);
  const detail = solid(2, 2, 1, 2, 3, 128);
  const snapP = Uint8Array.from(parent.data);
  const snapD = Uint8Array.from(detail.data);
  const bounds = { ...BOUNDS };
  composeGeographicImagery({
    width: 2, height: 2, bounds, parents: [parent], details: [detail],
    edgeFeatherTexels: 0,
  });
  assert.deepEqual(parent.data, snapP);
  assert.deepEqual(detail.data, snapD);
  assert.deepEqual(bounds, BOUNDS);
});

test('malformed dimensions, bounds, budgets and data reject', () => {
  const ok = solid(2, 2, 0, 0, 0, 255);
  assert.throws(() => composeGeographicImagery({
    width: 0, height: 2, bounds: { ...BOUNDS }, parents: [ok],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 1025, height: 2, bounds: { ...BOUNDS }, parents: [ok],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { latMin: 10, latMax: 0, lonMin: 0, lonMax: 10 },
    parents: [ok],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { latMin: 0, latMax: 10, lonMin: 0, lonMax: 400 },
    parents: [ok],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS }, parents: [],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS },
    parents: [ok, ok, ok, ok, ok],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS }, parents: [ok],
    details: Array(9).fill(ok),
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS },
    parents: [{ width: 2, height: 2, bounds: { ...BOUNDS }, data: new Uint8Array(3) }],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { latMin: NaN, latMax: 10, lonMin: 0, lonMax: 10 },
    parents: [ok],
  }));
  assert.throws(() => composeGeographicImagery({
    width: 2, height: 2, bounds: { ...BOUNDS }, parents: [ok], edgeFeatherTexels: -1,
  }));
});
