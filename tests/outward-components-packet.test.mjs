import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyOutwardComponentsPacket as qualify } from '../engine/terrain/outward-components-packet.mjs';
import { globalReliefBoundContract, fineReliefBoundContract } from '../engine/terrain/relief-bound-contract.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';

const R = 6371000;
const coarseValues = (w, h) => Float32Array.from({ length: w * h }, (_, i) => -100 + Math.sin(i * .91) * 75);
function parentFixture(fine = false, radius = R) {
  const values = coarseValues(16, 8), coarse = decodeGlobalRelief(encodeGlobalRelief(16, 8, values));
  if (!fine) return { relief: coarse, values };
  const x = 71, y = 12;
  const tiles = Array.from({ length: 4 }, (_, i) => {
    const tx = (x + i % 2) % 72, ty = y + Math.floor(i / 2);
    return encodeReliefTile({ x: tx, y: ty, northPole: 0, southPole: 0,
      values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
        const gx = ((tx * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
        const gy = ty * 300 + Math.floor(n / TILE_SIZE) - 1;
        return 250 + 15 * Math.sin(gx / 40) + 20 * Math.cos(gy / 70);
      }) });
  });
  return { relief: createFineRelief(coarse, tiles, { x, y, radius }), values, coarse };
}
function fixture({ fine = false, radius = R, lat = 23, lon = 37,
  sample = (x, y) => 100 + 2 * x + 3 * y } = {}) {
  const parent = parentFixture(fine, radius), samples = Float32Array.from({ length: 63 }, (_, i) => sample(i % 9, Math.floor(i / 9)));
  const field = createPointHeightField(new Uint8Array(samples.buffer), {
    width: 9, height: 7, origin: [lon, lat], step: [.001, -.001],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: 2 });
  const relief = createPointRelief(parent.relief, field, { radius });
  return { packet: relief.gpuPacket(radius), relief, parent, samples };
}

// Independent pre-extraction producer oracle, including f64 pole means inside
// the slope calculation and the final f32 packet conversion.
function legacyGlobal(values, w, h, radius) {
  let np = 0, sp = 0;
  for (let x = 0; x < w; x++) { np += values[x] / w; sp += values[(h - 1) * w + x] / w; }
  let lo = Infinity, hi = -Infinity, dn = 0, de = 0; const angle = Math.PI / h;
  for (let y = 0; y < h; y++) {
    let east = 0, north = 0;
    for (let x = 0; x < w; x++) {
      const v = values[y * w + x]; lo = Math.min(lo, v); hi = Math.max(hi, v);
      east = Math.max(east, Math.abs(v - values[y * w + (x + 1) % w]));
      if (y < h - 1) north = Math.max(north, Math.abs(v - values[(y + 1) * w + x]));
      if (y === 0) dn = Math.max(dn, 2 * Math.abs(v - np) / angle);
      if (y === h - 1) dn = Math.max(dn, 2 * Math.abs(v - sp) / angle);
    }
    dn = Math.max(dn, north / angle);
    de = Math.max(de, east / (angle * Math.sin(Math.max(.5, Math.min(y - .5, h - y - 1.5)) * angle)));
  }
  const packet = new Float32Array(16 + values.length);
  packet.set([1, 1, w, h, lo, hi, Math.sqrt(1 + (dn ** 2 + de ** 2) / (radius + lo) ** 2) * 1.0001, np, sp]);
  packet.set(values, 16); return packet;
}
function legacyFine(parent, values, radius, y) {
  let lo = Infinity, hi = -Infinity, dx = 0, dy = 0;
  for (let j = 0; j < 602; j++) for (let i = 0; i < 602; i++) {
    const n = j * 602 + i, v = values[n]; lo = Math.min(lo, v); hi = Math.max(hi, v);
    if (i) dx = Math.max(dx, Math.abs(v - values[n - 1]));
    if (j) dy = Math.max(dy, Math.abs(v - values[n - 602]));
  }
  const rad = Math.PI / 180, cosine = Math.cos(Math.max(Math.abs(90 - y * 5), Math.abs(90 - (y + 2) * 5)) * rad);
  const inner = radius + Math.min(parent[4], lo), fine = Math.hypot(dx / cosine, dy) / (rad / 60 * inner);
  const delta = Math.max(Math.abs(hi - parent[4]), Math.abs(lo - parent[5]));
  const blend = 1.5 * Math.hypot(1 / cosine, 1) * delta / (.5 * rad * inner);
  const slope = Math.max(fine, Math.sqrt(Math.max(0, parent[6] ** 2 - 1))) + blend;
  return { minimum: Math.min(parent[4], lo), maximum: Math.max(parent[5], hi),
    bound: Math.fround(Math.sqrt(1 + slope * slope) * 1.0002) };
}

test('shared coarse contract and producer retain exact legacy packet bytes', () => {
  for (const [w, h] of [[4, 2], [16, 8], [32, 16]]) for (const radius of [100000, R, 1e9]) {
    const samples = coarseValues(w, h), expected = legacyGlobal(samples, w, h, radius);
    const packet = decodeGlobalRelief(encodeGlobalRelief(w, h, samples)).gpuPacket(radius);
    assert.deepEqual(new Uint32Array(packet.buffer), new Uint32Array(expected.buffer));
    const b = globalReliefBoundContract(samples, w, h, radius);
    assert.equal(b.bound, expected[6]); assert.equal(b.northPole, expected[7]); assert.equal(b.southPole, expected[8]);
  }
});

test('shared fine contract and actual wrapped-window producer retain legacy packet bytes', () => {
  const f = parentFixture(true), p = f.relief.gpuPacket(R), parent = f.coarse.gpuPacket(R), offset = p[9];
  const expectedBounds = legacyFine(parent, p.subarray(offset), R, p[12]);
  assert.deepEqual(fineReliefBoundContract(p.subarray(offset), {
    minimum: parent[4], maximum: parent[5], bound: parent[6],
  }, R, p[12]), expectedBounds);
  const expected = new Float32Array(p.length); expected.set(parent); expected.set(p.subarray(offset), offset);
  expected[4] = expectedBounds.minimum; expected[5] = expectedBounds.maximum; expected[6] = expectedBounds.bound;
  expected.set([offset, 602, 71, 12, .5, 10800, 0], 9);
  assert.deepEqual(new Uint32Array(p.buffer), new Uint32Array(expected.buffer));
});

test('actual producer coarse/fine point packets qualify and retain no mutable input', () => {
  for (const fine of [false, true]) {
    const f = fixture({ fine }), before = f.packet.slice(), result = qualify(f.packet);
    assert.equal(result.qualified, true, result.reason); assert.equal(result.radius, R);
    assert.equal(result.hasFine, fine); assert.ok(Object.isFrozen(result)); assert.deepEqual(f.packet, before);
    const retained = structuredClone(result); f.packet.fill(0); assert.deepEqual(result, retained);
  }
});

test('canonical f32 frames qualify across geography and rebases, including downward-rounded neighbor maxima', () => {
  for (const [lat, lon] of [[0, 0], [-70, 179.99], [84.9, -179.99]]) {
    const f = fixture({ lat, lon, sample: x => x % 2 ? 1 : -(2 ** -25) });
    for (const renderOrigin of [[0, 0, 0], [1e7, -2e6, 3e5]]) {
      const p = f.relief.gpuPacket(R, { bodyCenter: [50, -20, 30], renderOrigin });
      assert.equal(qualify(p).qualified, true, `${lat},${lon}: ${qualify(p).reason}`);
      assert.ok(p[p[15] + 28] < 1 + 2 ** -25);
    }
  }
});

test('forged statistics, poles, parent bounds and non-exact global envelope fail closed', () => {
  const { packet: p } = fixture(), d = p[15];
  for (const [slot, value, reason] of [[d + 26, 0, 'point-statistics'], [d + 27, 0, 'point-statistics'],
    [d + 28, 0, 'point-statistics'], [d + 29, 0, 'point-statistics'], [7, 0, 'parent-poles'],
    [8, 0, 'parent-poles'], [d + 3, 1, 'parent-bound'], [4, p[4] - 1, 'source-envelope'],
    [5, p[5] + 1, 'source-envelope']]) {
    const q = p.slice(); q[slot] = value; const result = qualify(q);
    assert.equal(result.qualified, false, `${slot}`); assert.equal(result.reason, reason, `${slot}`);
  }
  const f = fixture({ fine: true }).packet, q = f.slice(); q[q[9] + 100] = q[4];
  assert.equal(qualify(q).reason, 'parent-bound', 'new fine neighbor extremum must alter recomputed parent contract');
});

test('malformed grid, basis, radius and nonpolar domain reject without throwing', () => {
  const { packet: p } = fixture(), d = p[15];
  for (const [slot, value] of [[d + 7, 99999], [d + 7, 1e10], [d + 19, 0], [d + 19, 99],
    [d + 20, 0], [d + 21, 0], [d + 22, -1], [d + 23, 1], [d + 22, 1],
    [d + 8, 1.1], [d + 9, .1], [d + 13, 0], [d + 24, 1], [d + 25, -1], [d + 30, 1]]) {
    const q = p.slice(); q[slot] = value; assert.equal(qualify(q).qualified, false, `slot${slot}=${value}`);
  }
});

test('unsupported, padded, detached, shared, poisoned and oversized inputs return frozen rejection', () => {
  const p = fixture().packet, detached = p.slice(); structuredClone(detached.buffer, { transfer: [detached.buffer] });
  const shared = new Float32Array(new SharedArrayBuffer(p.byteLength)); shared.set(p);
  const padded = new Float32Array(p.length + 1); padded.set(p);
  const poisoned = p.slice(); poisoned[poisoned.length - 1] = NaN;
  const badVersion = p.slice(); badVersion[0] = 4;
  const parent2 = p.slice(); parent2[parent2[15]] = 2;
  for (const packet of [null, {}, [], new Float64Array(16), detached, shared, padded, poisoned, badVersion, parent2,
    new Float32Array(64 * 1024 * 1024 / 4 + 1)]) {
    let result; assert.doesNotThrow(() => { result = qualify(packet); });
    assert.equal(result.qualified, false); assert.ok(Object.isFrozen(result)); assert.equal(typeof result.reason, 'string');
  }
});
