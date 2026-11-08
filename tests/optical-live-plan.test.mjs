import test from 'node:test';
import assert from 'node:assert/strict';
import { planOpticalLiveView as plan } from '../engine/render/optical-live-plan.mjs';

const options = () => ({ width: 129, height: 67, features: { reflections: true, glossy: true } });
function cover(p) {
  const counts = new Uint8Array(p.width * p.height);
  for (const [x, y, w, h] of p.tiles) {
    assert.ok(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= p.width && y + h <= p.height);
    assert.ok(w <= p.capacity[0] && h <= p.capacity[1]);
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) counts[j * p.width + i]++;
  }
  assert.ok(counts.every(n => n === 1));
}

test('odd view uses exact row-major nonoverlapping edge tiles and a separate central full-view tile', () => {
  const p = plan(options());
  assert.deepEqual(p.tiles, [[0, 0, 64, 64], [64, 0, 64, 64], [128, 0, 1, 64],
    [0, 64, 64, 3], [64, 64, 64, 3], [128, 64, 1, 3]]);
  assert.deepEqual(p.centralTile, [0, 0, 129, 67]); assert.equal(p.tileCount, 6); cover(p);
  for (const [width, height, capacity] of [[1, 1, [1, 1]], [17, 9, [3, 2]], [127, 129, [128, 128]], [65, 1, [64, 1]]])
    cover(plan({ ...options(), width, height, capacity }));
});

test('exact nominal accounting reserves full continuation capacity, three packet slots and all static tiles', () => {
  const p = plan(options()), area = 129 * 67, mask = 17 * 9 * 4;
  assert.equal(p.fullViewBytes, 132 * area); assert.equal(p.temporalBytes, 48 * area);
  assert.equal(p.recordStride, 1520); assert.equal(p.recordBytes, 64 * 64 * 1520);
  assert.equal(p.tileMaskWords, 17 * 9); assert.equal(p.tileMaskBytes, mask);
  assert.equal(p.demandBytes, mask); assert.equal(p.storageAlignment, 256);
  assert.deepEqual(p.recordRoleBytes, { direct: 4096 * 16, specular: 4096 * 384, glossy: 4096 * 1120 });
  assert.equal(p.reactiveStepCount, 15); assert.equal(p.reactiveStepBytes, 15 * 32);
  assert.equal(p.perInFlightBytes, 16 + 32 + 32 + mask + 15 * 32);
  assert.equal(p.inFlightBytes, 3 * (80 + mask + 15 * 32)); assert.equal(p.staticTileBytes, 7 * 16);
  const expected = 180 * area + 64 * 64 * 1520 + mask + (80 + mask + 15 * 32) * 3 + 16 * 7;
  assert.equal(p.totalBytes, expected); assert.equal(p.continuationSlots, 1);
  assert.equal(plan({ ...options(), maxBytes: expected }).totalBytes, expected);
  assert.throws(() => plan({ ...options(), maxBytes: expected - 1 }), /budget/);
  assert.equal(p.nominalPayloadOnly, true); assert.equal(p.borrowedSceneResourcesIncluded, false);
  assert.equal(p.ordinaryAccepted, false); assert.equal(p.performanceAccepted, false);
});

test('feature policy always includes Direct and admits Glossy records only with reflections', () => {
  for (const [reflections, glossy, stride] of [[false, false, 16], [false, true, 16], [true, false, 400], [true, true, 1520]]) {
    const p = plan({ width: 1, height: 1, capacity: [128, 128], features: { reflections, glossy }, maxInFlightFrames: 1 });
    assert.equal(p.recordStride, stride); assert.equal(p.recordBytes, 128 * 128 * stride);
    assert.equal(p.totalBytes, 180 + p.recordBytes + 4 + 84 + 32);
    assert.ok(p.recordBytes <= 32 * 1024 ** 2);
  }
});

test('fresh deeply frozen metadata never aliases caller arrays or feature objects', () => {
  const input = { ...options(), capacity: [32, 16] }, saved = structuredClone(input), p = plan(input), q = plan(input);
  assert.deepEqual(input, saved); input.capacity[0] = 1; input.features.glossy = false;
  assert.deepEqual(p.capacity, [32, 16]); assert.equal(p.features.glossy, true);
  for (const value of [p, p.size, p.capacity, p.features, p.tiles, p.centralTile, p.recordRoleBytes, ...p.tiles]) assert.ok(Object.isFrozen(value));
  assert.notEqual(p.tiles, q.tiles); assert.notEqual(p.tiles[0], q.tiles[0]); assert.notEqual(p.features, q.features);
  assert.throws(() => { p.tiles[0][2] = 0; }, TypeError);
});

test('device-independent view, tile-count and byte caps reject instead of reducing resolution', () => {
  assert.throws(() => plan({ ...options(), width: 16385 }), /width/);
  assert.throws(() => plan({ ...options(), width: 4096, height: 2048, maxBytes: 2 ** 31 }), /pixels/);
  assert.throws(() => plan({ ...options(), width: 65, height: 65, capacity: [1, 1] }), /tile count/);
  const exactTiles = plan({ ...options(), width: 64, height: 64, capacity: [1, 1] }); assert.equal(exactTiles.tileCount, 4096);
  const largest = plan({ ...options(), width: 2048, height: 2048, capacity: [128, 128], maxBytes: 2 ** 31 });
  assert.equal(largest.width * largest.height, 4 * 1024 ** 2); assert.ok(largest.totalBytes > 128 * 1024 ** 2);
  assert.throws(() => plan({ ...options(), width: 2048, height: 2048 }), /budget/);
});

test('strict scalar, dense capacity and exact feature validation reject malformed input', () => {
  for (const input of [null, [], false, 1, { ...options(), extra: true }]) assert.throws(() => plan(input));
  for (const key of ['width', 'height', 'maxBytes', 'maxInFlightFrames', 'storageAlignment'])
    for (const value of [0, -1, .5, NaN, Infinity, '3', null, true]) assert.throws(() => plan({ ...options(), [key]: value }));
  for (const capacity of [[0, 1], [1, 129], [1.5, 2], [1], [1, 2, 3], new Uint32Array([64, 64]), [, 64], [64, undefined]])
    assert.throws(() => plan({ ...options(), capacity }));
  for (const features of [undefined, null, [], {}, { reflections: true }, { reflections: 1, glossy: false },
    { reflections: false, glossy: null }, { reflections: true, glossy: true, extra: false },
    Object.create({ reflections: true, glossy: true }), { reflections: true, glossy: true, [Symbol('extra')]: 1 }])
    assert.throws(() => plan({ ...options(), features }));
  assert.throws(() => plan({ ...options(), maxInFlightFrames: 9 }));
  assert.throws(() => plan({ ...options(), maxBytes: 2 ** 31 + 1 }));
  for (const storageAlignment of [1, 2, 3, 5, 12, 4097, 8192]) assert.throws(() => plan({ ...options(), storageAlignment }));
});

test('aligns every role independently and includes one static demand texture outside in-flight slots', () => {
  for (const storageAlignment of [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096]) {
    const p = plan({ ...options(), width: 1, height: 1, capacity: [1, 1], storageAlignment, maxInFlightFrames: 2 });
    const round = n => Math.ceil(n / storageAlignment) * storageAlignment;
    assert.deepEqual(p.recordRoleBytes, { direct: round(16), specular: round(384), glossy: round(1120) });
    assert.equal(p.recordBytes, round(16) + round(384) + round(1120));
    const expected = 180 + p.recordBytes + 4 + 2 * 84 + 32;
    assert.equal(p.totalBytes, expected);
    assert.throws(() => plan({ ...options(), width: 1, height: 1, capacity: [1, 1], storageAlignment,
      maxInFlightFrames: 2, maxBytes: expected - 1 }), /budget/);
  }
  const p = plan({ ...options(), width: 1, height: 1, capacity: [1, 1] });
  assert.equal(p.recordBytes, 2048); assert.notEqual(p.recordBytes, Math.ceil(1520 / 256) * 256);
  for (const [reflections, glossy, expected] of [[false, true, 256], [true, false, 768]]) {
    const q = plan({ ...options(), width: 1, height: 1, capacity: [1, 1], features: { reflections, glossy } });
    assert.equal(q.recordBytes, expected);
  }
});

test('feature getters are snapshotted once before validation and accounting', () => {
  let reads = 0;
  const features = { get reflections() { reads++; return true; }, get glossy() { reads++; return false; } };
  const p = plan({ ...options(), features }); assert.equal(reads, 2);
  assert.deepEqual(p.features, { reflections: true, glossy: false }); assert.equal(p.recordStride, 400);
});
