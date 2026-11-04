import test from 'node:test';
import assert from 'node:assert/strict';
import { orderSecondaryRays } from '../tools/secondary-ray-order.mjs';

const geometry = (radius = 1000) => ({
  radius, cameraHeight: 10, cameraPosition: [0, 0, radius + 10], bodyCenter: [0, 0, 0],
});
function records(rows) {
  const bytes = new Uint8Array(rows.length * 32);
  const view = new DataView(bytes.buffer);
  rows.forEach((row, i) => row.forEach((v, w) => view.setFloat32(i * 32 + w * 4, v, true)));
  return bytes;
}
const ray = (origin, direction, tag = -0) => [...origin, tag, ...direction, tag];

test('byte preservation, inverse bijection, fixed keys, stable ties and bounds', () => {
  const rows = [
    ray([0, 0, 1010], [0, 0, 1], -0),
    ray([0, 0, 1010], [0, 0, -1], 123),
    ray([0, 0, 1010], [1, 0, 0], -17),
    ray([0, 0, 1010], [0, 0, -2], 456),
  ];
  const input = records(rows);
  const before = input.slice();
  const result = orderSecondaryRays(input, geometry());
  assert.deepEqual([...result.keys], [28, 2, 16, 2]);
  assert.deepEqual([...result.newToOriginal], [1, 3, 2, 0]);
  assert.deepEqual([...result.originalToNew], [3, 0, 2, 1]);
  assert.equal(result.bucketCounts.length, 32);
  assert.equal(result.bucketCounts.reduce((a, b) => a + b), rows.length);
  assert.equal(new Set(result.newToOriginal).size, rows.length);
  result.newToOriginal.forEach((original, next) => {
    assert.equal(result.originalToNew[original], next);
    assert.deepEqual(result.orderedBytes.slice(next * 32, (next + 1) * 32),
      before.slice(original * 32, (original + 1) * 32));
    assert.ok(result.keys[original] <= 31);
  });
  assert.deepEqual(input, before);
});

test('all eight equal cosine buckets including clamped endpoints', () => {
  const cosines = [-1, -0.875, -0.625, -0.375, -0.125, 0.125, 0.375, 0.625, 0.875, 1];
  const input = records(cosines.map((c) => ray([0, 0, 1010], [Math.sqrt(1 - c * c), 0, c])));
  assert.deepEqual([...orderSecondaryRays(input, geometry()).keys].map((k) => k >> 2),
    [0, 0, 1, 2, 3, 4, 5, 6, 7, 7]);
});

test('mixed records preserve every byte with stable key order and histogram', () => {
  const rows = Array.from({ length: 513 }, (_, i) => ray(
    [(i % 19) * 71, (i % 7) * -43, 500 + (i % 23) * 53],
    [(i % 11) - 5, (i % 13) - 6, (i % 17) - 8 || 1], i - 256));
  const input = records(rows);
  const result = orderSecondaryRays(input, geometry());
  const histogram = new Uint32Array(32);
  const seen = new Set();
  let previousKey = -1;
  let previousIndex = -1;
  result.newToOriginal.forEach((original, next) => {
    const key = result.keys[original];
    assert.ok(key >= previousKey && key < 32);
    if (key === previousKey) assert.ok(original > previousIndex);
    assert.ok(!seen.has(original) && original < rows.length);
    seen.add(original);
    assert.equal(result.originalToNew[original], next);
    assert.deepEqual(result.orderedBytes.subarray(next * 32, (next + 1) * 32),
      input.subarray(original * 32, (original + 1) * 32));
    histogram[key]++;
    previousKey = key;
    previousIndex = original;
  });
  assert.equal(seen.size, rows.length);
  assert.deepEqual(result.bucketCounts, histogram);
  const savedInput = input.slice();
  for (const array of Object.values(result)) array.fill(0);
  assert.deepEqual(input, savedInput);
});

test('fixed metre span boundaries, positive half-ray, misses and tangencies', () => {
  for (const [radius, bucket] of [[49, 0], [50, 1], [499, 1], [500, 2], [4999, 2], [5000, 3]]) {
    const input = records([ray([0, 0, radius + 10], [0, 0, -1])]);
    assert.equal(orderSecondaryRays(input, geometry(radius)).keys[0], bucket);
  }
  const input = records([
    ray([0, 0, 900], [0, 0, 1]), // Inside: only the positive 100m segment.
    ray([0, 0, 1000], [1, 0, 0]), // Tangent.
    ray([0, 0, 1010], [0, 0, 1]), // Intersection is entirely behind.
  ]);
  assert.deepEqual([...orderSecondaryRays(input, geometry()).keys], [29, 16, 28]);
});

test('stable body-relative reconstruction uses declared height, not world radius', () => {
  const g = { radius: 1000, cameraHeight: 10,
    cameraPosition: [1e20, 0, 0], bodyCenter: [1e20, -1e10, 0] };
  const input = records([ray([1e20, 0, 0], [0, -1, 0])]);
  // Float32 origin's x residual is intentional; use an exactly representable camera.
  g.cameraPosition[0] = new DataView(input.buffer).getFloat32(0, true);
  g.bodyCenter[0] = g.cameraPosition[0];
  assert.equal(orderSecondaryRays(input, g).keys[0], 2);
});

test('non-unit, subnormal, huge finite directions and large/small geometry', () => {
  for (const magnitude of [2 ** -149, 3e38]) {
    assert.equal(orderSecondaryRays(records([ray([0, 0, 1010], [0, 0, -magnitude])]), geometry()).keys[0], 2);
  }
  for (const radius of [1e-200, 1e200]) {
    const g = { radius, cameraHeight: radius, cameraPosition: [0, 0, 1], bodyCenter: [0, 0, 0] };
    const result = orderSecondaryRays(records([ray([0, 0, 1], [0, 0, -1])]), g);
    assert.equal(result.keys[0], radius < 1 ? 0 : 3);
  }
});

test('offset input, empty input, no mutation and independent owned snapshots', () => {
  const storage = new Uint8Array(70).fill(91);
  storage.set(records([ray([0, 0, 1010], [0, 0, -1])]), 3);
  const input = storage.subarray(3, 35);
  const before = storage.slice();
  const g = geometry();
  const savedGeometry = structuredClone(g);
  const result = orderSecondaryRays(input, g);
  assert.deepEqual(storage, before);
  assert.deepEqual(g, savedGeometry);
  const arrays = Object.values(result);
  assert.equal(new Set(arrays.map((a) => a.buffer)).size, 5);
  arrays.forEach((a) => assert.ok(a.buffer instanceof ArrayBuffer && a.buffer !== input.buffer));
  input.fill(0);
  g.cameraPosition.fill(0);
  assert.deepEqual(result.orderedBytes, before.slice(3, 35));
  const again = orderSecondaryRays(before.subarray(3, 35), savedGeometry);
  arrays.forEach((a) => a.fill(0));
  assert.equal(again.keys[0], 2);
  assert.deepEqual(storage, new Uint8Array(before.map((v, i) => i >= 3 && i < 35 ? 0 : v)));
  const empty = orderSecondaryRays(new Uint8Array(), geometry());
  assert.equal(empty.orderedBytes.length, 0);
  assert.equal(empty.bucketCounts.reduce((a, b) => a + b), 0);
});

test('reject malformed records, every nonfinite word, zero directions and invalid strides', () => {
  for (const bad of [null, [], new Float32Array(8), new DataView(new ArrayBuffer(32)),
    Buffer.alloc(32), new Uint8Array(1), new Uint8Array(31), new Uint8Array(33),
    new Uint8Array(new SharedArrayBuffer(32))]) {
    assert.throws(() => orderSecondaryRays(bad, geometry()));
  }
  for (let word = 0; word < 8; word++) {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const input = records([ray([0, 0, 1010], [0, 0, -1])]);
      new DataView(input.buffer).setFloat32(word * 4, bad, true);
      const before = input.slice();
      assert.throws(() => orderSecondaryRays(input, geometry()));
      assert.deepEqual(input, before);
    }
  }
  assert.throws(() => orderSecondaryRays(records([ray([0, 0, 1010], [0, -0, 0])]), geometry()));
  const detached = new Uint8Array(32);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  assert.throws(() => orderSecondaryRays(detached, geometry()));
});

test('reject absent, nonfinite, nonpositive, degenerate and overflowing geometry', () => {
  const input = records([ray([0, 0, 1010], [0, 0, -1])]);
  for (const bad of [undefined, null, {},
    ...['radius', 'cameraHeight'].flatMap((field) => [0, -1, NaN, Infinity, '1000'].map((v) => ({ ...geometry(), [field]: v }))),
    ...['cameraPosition', 'bodyCenter'].flatMap((field) => [null, [1, 2], [1, 2, NaN], new Float64Array(3)].map((v) => ({ ...geometry(), [field]: v }))),
    { ...geometry(), cameraPosition: [0, 0, 0] },
    { ...geometry(), radius: Number.MAX_VALUE, cameraHeight: Number.MAX_VALUE },
    { ...geometry(), cameraPosition: [Number.MAX_VALUE, 0, 0], bodyCenter: [-Number.MAX_VALUE, 0, 0] },
  ]) assert.throws(() => orderSecondaryRays(input, bad));
  assert.throws(() => orderSecondaryRays(records([ray([0, 0, 0], [1, 0, 0])]), geometry()));
});
