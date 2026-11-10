import test from 'node:test';
import assert from 'node:assert/strict';
import { appendPointLocalStatistics } from '../tools/research/point-local-statistics.mjs';
import { assertSinglePointReliefPacket } from '../engine/terrain/relief-source-capability.mjs';

function packet(w = 7, h = 6, sample = (x, y) => x * x - y * 3, fine = false) {
  const d = 24 + (fine ? 602 * 602 : 0);
  const p = new Float32Array(d + 40 + w * h);
  p.set([3, 1, 4, 2, -12000, 10000, 10000, 0, 0]);
  p[15] = d;
  if (fine) p.set([24, 602, 0, 1, .5, 10800], 9);
  p[d] = 1; p[d + 2] = d + 40; p[d + 3] = 10000;
  p[d + 11] = w; p[d + 15] = h;
  p[d + 32] = 1; p[d + 33] = 3855; p[d + 36] = 100;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    p[d + 40 + y * w + x] = sample(x, y);
  }
  return p;
}

// Literal row-vector reductions from globalReliefPointLocalTrace, retained by
// pointFusionLocalTrace. Subtractions round before the min/max reductions.
function canonicalWindow(p, x0, y0) {
  const d = p[15], w = p[d + 11], data = p[d + 2];
  let dx = [Math.fround(1e30), -Math.fround(1e30)], dy = [...dx];
  let heights = [...dx], previous = [0, 0, 0, 0];
  for (let y = 0; y < 4; y++) {
    const at = data + (y0 + y) * w + x0;
    const row = Array.from(p.subarray(at, at + 4));
    heights = [Math.min(heights[0], Math.min(Math.min(row[0], row[1]), Math.min(row[2], row[3]))),
      Math.max(heights[1], Math.max(Math.max(row[0], row[1]), Math.max(row[2], row[3])))];
    const deltaX = row.slice(1).map((v, i) => Math.fround(v - row[i]));
    dx = [Math.min(dx[0], Math.min(Math.min(deltaX[0], deltaX[1]), deltaX[2])),
      Math.max(dx[1], Math.max(Math.max(deltaX[0], deltaX[1]), deltaX[2]))];
    if (y > 0) {
      const delta = row.map((v, i) => Math.fround(v - previous[i]));
      dy = [Math.min(dy[0], Math.min(Math.min(delta[0], delta[1]), Math.min(delta[2], delta[3]))),
        Math.max(dy[1], Math.max(Math.max(delta[0], delta[1]), Math.max(delta[2], delta[3])))];
    }
    previous = row;
  }
  return new Float32Array([...dx, ...dy, ...heights]);
}

function checkEveryWindow(p) {
  const r = appendPointLocalStatistics(p);
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    const at = r.tableOffset + (y * r.width + x) * 6;
    assert.deepEqual(r.gpuPacket.subarray(at, at + 6), canonicalWindow(p, x, y), `window ${x},${y}`);
  }
  return r;
}

test('appends exact header/table and preserves input and prefix bits, including subarray offsets', () => {
  for (const fine of [false, true]) {
    const original = packet(7, 6, (x, y) => x === 0 && y === 0 ? -0 : x - y, fine);
    const storage = new Float32Array(original.length + 7).fill(123);
    storage.set(original, 3);
    const p = storage.subarray(3, 3 + original.length), before = storage.slice();
    const r = checkEveryWindow(p);
    assert.deepEqual(storage, before);
    assert.notEqual(r.gpuPacket.buffer, p.buffer);
    assert.equal(r.logicalFloatCount, p.length);
    assert.equal(r.headerOffset, p.length);
    assert.equal(r.tableOffset, p.length + 8);
    assert.equal(r.width, 4); assert.equal(r.height, 3);
    assert.equal(r.gpuPacket.length, p.length + 8 + 4 * 3 * 6);
    assert.equal(r.bytes, r.gpuPacket.length * 4);
    assert.deepEqual(Array.from(r.gpuPacket.subarray(r.headerOffset, r.tableOffset)),
      [8123457, 1, p.length, 4, 3, 6, 7, 6]);
    assert.deepEqual(new Uint32Array(r.gpuPacket.buffer, 0, p.length),
      new Uint32Array(p.buffer, p.byteOffset, p.length));
    assert.doesNotThrow(() => assertSinglePointReliefPacket(r.gpuPacket.subarray(0, r.logicalFloatCount)));
    assert.throws(() => assertSinglePointReliefPacket(r.gpuPacket));
    assert.throws(() => appendPointLocalStatistics(r.gpuPacket));
    r.gpuPacket[0] = 99;
    assert.deepEqual(storage, before);
  }
});

test('single window and constant, increasing, decreasing and alternating source grids', () => {
  for (const [w, h] of [[4, 4], [4, 9], [9, 4], [8, 11]]) {
    for (const sample of [() => 2.5, (x, y) => x + y * 10,
      (x, y) => -x - y * 10, (x, y) => (x + y) % 2 ? -12000 : 10000]) {
      checkEveryWindow(packet(w, h, sample));
    }
  }
});

test('deterministic random finite and extreme envelope values match f32 row differences', () => {
  let seed = 0x31415926;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const extreme = [-12000, 10000, -0, 0, 2 ** -149, -(2 ** -149), 9999.999, -11999.999];
  for (let i = 0; i < 24; i++) {
    checkEveryWindow(packet(4 + i % 10, 4 + i % 7,
      () => random() < .4 ? extreme[Math.floor(random() * extreme.length)] : random() * 22000 - 12000));
  }
  // This subtraction is not exactly representable without the required fround.
  const p = packet(4, 4, x => x % 2 ? 10000 : Math.fround(.0003));
  assert.notEqual(p[p[15] + 42] - p[p[15] + 41], Math.fround(p[p[15] + 42] - p[p[15] + 41]));
  checkEveryWindow(p);
});

test('rejects dimension-three grids consistently, even though logical admission permits them', () => {
  for (const [w, h] of [[3, 3], [3, 7], [7, 3]]) {
    const p = packet(w, h);
    assert.doesNotThrow(() => assertSinglePointReliefPacket(p));
    assert.throws(() => appendPointLocalStatistics(p), /4x4 window/);
  }
});

test('rejects malformed, v4, untyped, nonfinite, shared and padded logical inputs', () => {
  for (const mutate of [p => p[0] = 4, p => p[1] = 0, p => p[15]++,
    p => p[p[15] + 2]++, p => p[p[15] + 11] = 4.5,
    p => p[p[15] + 37] = 1, p => p[p.length - 1] = Infinity,
    p => p[p.length - 1] = NaN, p => p[p.length - 1] = 10001]) {
    const p = packet(); mutate(p);
    const before = p.slice();
    assert.throws(() => appendPointLocalStatistics(p));
    assert.deepEqual(p, before);
  }
  const p = packet();
  for (const invalid of [null, [], Array.from(p), new Float64Array(p),
    p.subarray(0, p.length - 1), new Float32Array([...p, 0])]) {
    assert.throws(() => appendPointLocalStatistics(invalid));
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    const shared = new Float32Array(new SharedArrayBuffer(p.byteLength)); shared.set(p);
    assert.throws(() => appendPointLocalStatistics(shared));
  }
});
