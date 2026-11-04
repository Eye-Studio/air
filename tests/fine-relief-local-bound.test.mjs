import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief, globalReliefHeightRange, isOwnedGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, decodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

const R = 6371000, RAD = Math.PI / 180;
const mod = (a, b) => ((a % b) + b) % b;
function globalFixture(width = 720, fn = () => 100) {
  const height = width / 2;
  const values = Float32Array.from({ length: width * height }, (_, n) => fn(n % width, Math.floor(n / width)));
  return { field: decodeGlobalRelief(encodeGlobalRelief(width, height, values)), values, width, height };
}
function fineFixture(plan, fn = (x, y) => 300 + 40 * Math.sin(x / 31) + 25 * Math.cos(y / 47)) {
  const bytes = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) =>
      fn(mod(x * 300 + n % TILE_SIZE - 1, 21600), y * 300 + Math.floor(n / TILE_SIZE) - 1)) }));
  // Exercise all four genuine decoders, not an adapter posing as a fine source.
  bytes.forEach(data => assert.equal(decodeReliefTile(data).verticalCrs, 3855));
  return bytes;
}
function sourceSample({ values, width, height }, lat, lon) {
  // Preserve the legacy evaluation order so height parity is bit-exact.
  const x = mod(lon + 180, 360) / 360 * width - .5;
  const y = (90 - lat) / 180 * height - .5;
  const row = j => {
    const i = Math.floor(x), f = x - i;
    return values[j * width + mod(i, width)] * (1 - f) + values[j * width + mod(i + 1, width)] * f;
  };
  if (y < 0 || y > height - 1) {
    const j = y < 0 ? 0 : height - 1;
    let pole = 0;
    for (let i = 0; i < width; i++) pole += values[j * width + i] / width;
    return pole + (row(j) - pole) * (y < 0 ? (y + .5) * 2 : (height - .5 - y) * 2);
  }
  const j = Math.floor(y), f = y - j;
  return row(j) * (1 - f) + row(Math.min(j + 1, height - 1)) * f;
}
function up32(value) {
  const f = new Float32Array([value]);
  if (f[0] < value) new Uint32Array(f.buffer)[0]++;
  return f[0];
}
function floorF32(value) {
  assert.ok(Number.isFinite(value) && value > 0);
  const rounded = Math.fround(value);
  if (rounded <= value) return rounded;
  // Arithmetic predecessor, independent of the core's integer-bit decrement.
  const exponent = Math.floor(Math.log2(rounded));
  const spacing = 2 ** (exponent - (rounded === 2 ** exponent ? 24 : 23));
  return rounded - spacing;
}
function roundedDomain(radius, minimum) {
  const physical = radius + minimum, uploaded = Math.fround(radius);
  return Number.isFinite(uploaded) ? floorF32(Math.min(physical, uploaded + minimum)) : physical;
}
// Independent pre-change factory: assemble directly from encoded tile payloads.
function legacyFactory(fixture, bytes, plan, radius = R) {
  const parent = fixture.field.gpuPacket(radius), size = 602;
  const values = new Float32Array(size * size);
  let low = Infinity, high = -Infinity, dx = 0, dy = 0;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const tx = i > 300 ? 1 : 0, ty = j > 300 ? 1 : 0;
    const data = bytes[ty * 2 + tx];
    const value = new DataView(data.buffer, data.byteOffset, data.byteLength)
      .getFloat32(32 + ((j - ty * 300) * 302 + i - tx * 300) * 4, true);
    const n = j * size + i;
    values[n] = value;
    low = Math.min(low, value); high = Math.max(high, value);
    if (i) dx = Math.max(dx, Math.abs(value - values[n - 1]));
    if (j) dy = Math.max(dy, Math.abs(value - values[n - size]));
  }
  const packet = new Float32Array(parent.length + values.length);
  packet.set(parent); packet.set(values, parent.length);
  packet[4] = Math.min(parent[4], low); packet[5] = Math.max(parent[5], high);
  const inner = radius + packet[4];
  const cosine = Math.cos(Math.max(Math.abs(90 - plan.y * 5), Math.abs(80 - plan.y * 5)) * RAD);
  const rawParentSlope = Math.sqrt(Math.max(0, parent[6] ** 2 - 1));
  function bound(minimum, maximum, targetInner = inner, rescale = true) {
    const fineSlope = Math.hypot(dx / cosine, dy) / (RAD / 60 * targetInner);
    const contrast = Math.max(Math.abs(high - minimum), Math.abs(low - maximum));
    const blend = 1.5 * Math.hypot(1 / cosine, 1) * contrast / (.5 * RAD * targetInner);
    const slope = Math.max(fineSlope, rawParentSlope * (rescale ? (radius + parent[4]) / targetInner : 1)) + blend;
    return Math.sqrt(1 + slope * slope) * 1.0002;
  }
  packet[6] = bound(parent[4], parent[5], inner, false);
  packet.set([parent.length, size, plan.x, plan.y, .5, 10800, 0], 9);
  return { packet, bound, sample(lat, lon) {
    const coarse = sourceSample(fixture, lat, lon);
    const e = mod(lon + 180 - plan.x * 5, 360), s = 90 - plan.y * 5 - lat;
    if (e >= 10 || s <= 0 || s >= 10) return coarse;
    const smooth = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
    const w = smooth(Math.min(e, 10 - e) / .5) * smooth(Math.min(s, 10 - s) / .5);
    if (!w) return coarse;
    const gx = e * 60 + .5, gy = s * 60 + .5;
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    const row = y => values[y * size + i] * (1 - fx) + values[y * size + i + 1] * fx;
    return coarse + (row(j) * (1 - fy) + row(j + 1) * fy - coarse) * w;
  } };
}
const domain = plan => ({ south: 80 - plan.y * 5, north: 90 - plan.y * 5,
  west: plan.x * 5 - 180, longitudeSpan: 10 });
function assertSameWordsExceptBound(actual, expected) {
  const a = new Uint32Array(actual.buffer, actual.byteOffset, actual.length);
  const b = new Uint32Array(expected.buffer, expected.byteOffset, expected.length);
  assert.equal(a.length, b.length);
  assert.deepEqual(a.subarray(0, 6), b.subarray(0, 6));
  assert.deepEqual(a.subarray(7), b.subarray(7));
}

test('remote parent extreme lowers only word 6; exact legacy/source heights and defensive packets', () => {
  const fixture = globalFixture(720, (x, y) => x === 180 && y === 180 ? -12000 : 100);
  const plan = fineReliefPlan(20, 20), bytes = fineFixture(plan);
  const legacy = legacyFactory(fixture, bytes, plan);
  const fine = createFineRelief(fixture.field, bytes, { ...plan, radius: R });
  const packet = fine.gpuPacket(R), range = globalReliefHeightRange(fixture.field, domain(plan));
  assert.ok(packet[6] < legacy.packet[6], 'remote extreme must not inflate blend contrast');
  assert.equal(packet[6], up32(legacy.bound(range.minimum, range.maximum, roundedDomain(R, legacy.packet[4]))));
  assertSameWordsExceptBound(packet, legacy.packet);
  const { north, west } = domain(plan);
  for (const s of [-1, 0, 1e-7, .01, .25, .5, 3.141, 5, 9.5, 9.99, 10, 11]) {
    for (const e of [-1, 0, 1e-7, .25, .5, 4.123, 5, 9.75, 10, 11]) {
      assert.equal(fine.sampleHeight(north - s, west + e), legacy.sample(north - s, west + e));
    }
  }
  packet.fill(-999);
  assertSameWordsExceptBound(fine.gpuPacket(R), legacy.packet);
  assert.equal(fine.gpuPacket(R)[6], up32(legacy.bound(range.minimum, range.maximum, roundedDomain(R, legacy.packet[4]))));
  assert.throws(() => fine.gpuPacket(R + 1), /radius/);
  assert.equal(isOwnedGlobalRelief(fine), false);
});

test('spread adapters cannot claim owned range and must retain whole-parent contrast', () => {
  const fixture = globalFixture(720, (x, y) => x === 10 && y === 100 ? -12000 : 100);
  const plan = fineReliefPlan(0, 0), bytes = fineFixture(plan);
  const clone = { ...fixture.field }, legacy = legacyFactory(fixture, bytes, plan);
  assert.equal(isOwnedGlobalRelief(fixture.field), true);
  for (const fake of [clone, Object.create(fixture.field), { ...fixture.field, owned: true }, null]) {
    assert.equal(isOwnedGlobalRelief(fake), false);
    assert.throws(() => globalReliefHeightRange(fake, domain(plan)), TypeError);
  }
  const packet = createFineRelief(clone, bytes, { ...plan, radius: R }).gpuPacket(R);
  const parent = fixture.field.gpuPacket(R);
  assert.equal(packet[6], up32(legacy.bound(parent[4], parent[5], roundedDomain(R, legacy.packet[4]))));
  assert.ok(packet[6] > createFineRelief(fixture.field, bytes, { ...plan, radius: R }).gpuPacket(R)[6]);
  assertSameWordsExceptBound(packet, legacy.packet);
});

test('closed support includes all four corner texels and dateline neighbors', () => {
  for (const west of [10.25, 179.25, -180.75]) {
    // 0.5-degree grid: query corners land exactly at pixel centers.
    const query = { south: 19.75, north: 20.25, west, longitudeSpan: .5 };
    const ix = Math.floor(mod(west + 180, 360) * 2 - .5);
    const iy = Math.floor((90 - query.north) * 2 - .5);
    for (const [cx, cy] of [[ix - 1, iy - 1], [ix + 2, iy - 1], [ix - 1, iy + 2], [ix + 2, iy + 2]]) {
      const fixture = globalFixture(720, (x, y) => x === mod(cx, 720) && y === cy ? -7000 : 100);
      const range = globalReliefHeightRange(fixture.field, query);
      assert.equal(range.scope, 'local-support');
      assert.ok(range.minimum <= -7000, `closed corner ${west}/${cx}/${cy}`);
      assert.ok(Object.isFrozen(range));
      for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) {
        const h = sourceSample(fixture, query.south + j / 16, west + i / 16);
        assert.ok(h >= range.minimum && h <= range.maximum);
      }
    }
  }
});

test('range covers polar caps, full longitude and bounded-budget global fallback', () => {
  const fixture = globalFixture(72, (x, y) => y === 0 ? x * 20 : y === 35 ? -x * 30 : 100);
  for (const query of [
    { south: 89, north: 90, west: 179, longitudeSpan: 3 },
    { south: -90, north: -89, west: -181, longitudeSpan: 3 },
    { south: -90, north: 90, west: 43, longitudeSpan: 360 },
    { south: 84, north: 84, west: 180, longitudeSpan: 0 },
  ]) {
    const range = globalReliefHeightRange(fixture.field, query);
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 10; j++) {
      const value = sourceSample(fixture, query.south + (query.north - query.south) * j / 10,
        query.west + query.longitudeSpan * i / 40);
      assert.ok(range.minimum <= value && value <= range.maximum);
    }
  }
  const fallback = globalReliefHeightRange(fixture.field, { south: 10, north: 20, west: 10, longitudeSpan: 10, maxSupportCells: 1 });
  assert.equal(fallback.scope, 'global-fallback');
  assert.equal(fallback.supportCells, 0);
  assert.ok(fallback.minimum <= -2130 && fallback.maximum >= 1420);
});

test('invalid support queries fail closed', () => {
  const { field } = globalFixture(16), valid = { south: 10, north: 20, west: 0, longitudeSpan: 10 };
  for (const patch of [
    { south: -91 }, { north: 91 }, { south: 21 }, { north: NaN }, { west: Infinity },
    { west: 1e9 + 1 }, { west: 1e9, longitudeSpan: 1 }, { longitudeSpan: -1 },
    { longitudeSpan: 361 }, { longitudeSpan: '10' }, { maxSupportCells: 0 },
    { maxSupportCells: 1.5 }, { maxSupportCells: Infinity }, { maxSupportCells: 4320 * 2160 + 1 },
  ]) assert.throws(() => globalReliefHeightRange(field, { ...valid, ...patch }), RangeError);
  assert.throws(() => globalReliefHeightRange(field), RangeError);
});

test('fine factory automatically falls back when owned support exceeds default budget', () => {
  const fixture = globalFixture(2400, (x, y) => x === 1 && y === 600 ? -9000 : 100);
  const plan = fineReliefPlan(0, 0), bytes = fineFixture(plan, () => 250);
  const range = globalReliefHeightRange(fixture.field, domain(plan));
  assert.equal(range.scope, 'global-fallback');
  const legacy = legacyFactory(fixture, bytes, plan);
  const packet = createFineRelief(fixture.field, bytes, { ...plan, radius: R }).gpuPacket(R);
  assert.equal(packet[6], up32(legacy.bound(range.minimum, range.maximum, roundedDomain(R, legacy.packet[4]))));
  assertSameWordsExceptBound(packet, legacy.packet);
});

test('parent slope is rescaled when fine minimum lowers the mixed inner radius', () => {
  const fixture = globalFixture(720, (x, y) => x === 100 && y === 180 ? 10000 : 9000);
  const plan = fineReliefPlan(0, 0), bytes = fineFixture(plan, () => -12000), radius = 100000;
  const legacy = legacyFactory(fixture, bytes, plan, radius);
  const range = globalReliefHeightRange(fixture.field, domain(plan));
  const packet = createFineRelief(fixture.field, bytes, { ...plan, radius }).gpuPacket(radius);
  assert.ok(fixture.field.gpuPacket(radius)[4] > packet[4]);
  const inner = roundedDomain(radius, legacy.packet[4]);
  assert.equal(packet[6], up32(legacy.bound(range.minimum, range.maximum, inner)));
  assert.ok(packet[6] > up32(legacy.bound(range.minimum, range.maximum, inner, false)), 'unscaled-parent mutant must fail');
});

test('independent F32 floor handles exact values, binade edges and upward rounding', () => {
  for (const [value, expected] of [[1, 1], [1 - 2 ** -26, 1 - 2 ** -24],
    [1 + 3 * 2 ** -25, 1], [88000.131, 88000.125], [6371000.375, 6371000]]) {
    assert.equal(floorF32(value), expected);
    assert.equal(Math.fround(expected), expected);
    assert.ok(expected <= value);
  }
});

for (const [radius, direction] of [[100000.001, 'down'], [100000.006, 'up']]) {
  test(`fractional uploaded radius rounds ${direction}: all slopes cover lower domain`, () => {
    const fixture = globalFixture(720, (x, y) => x === 100 && y === 180 ? 10000 : 9000);
    const plan = fineReliefPlan(0, 0), bytes = fineFixture(plan, () => -11999.875);
    const legacy = legacyFactory(fixture, bytes, plan, radius);
    const fine = createFineRelief(fixture.field, bytes, { ...plan, radius });
    const packet = fine.gpuPacket(radius), parent = fixture.field.gpuPacket(radius);
    const range = globalReliefHeightRange(fixture.field, domain(plan));
    const uploaded = Math.fround(radius), inner = roundedDomain(radius, packet[4]);
    assert.equal(uploaded < radius, direction === 'down');
    assert.ok(inner <= radius + packet[4] && inner <= uploaded + packet[4]);
    assert.equal(inner, Math.fround(inner));
    assert.ok(parent[4] > packet[4]);
    const target = legacy.bound(range.minimum, range.maximum, inner);
    assert.equal(packet[6], up32(target));
    assert.ok(packet[6] >= target);
    for (const domainInner of [radius + packet[4], uploaded + packet[4]]) {
      assert.ok(packet[6] >= legacy.bound(range.minimum, range.maximum, domainInner));
    }
    assert.ok(target > legacy.bound(range.minimum, range.maximum));
    // Different real bounds can share one outward-rounded word; the up case separates them.
    if (direction === 'up') {
      assert.ok(packet[6] > up32(legacy.bound(range.minimum, range.maximum)), 'physical-only-domain mutant must fail');
    }
    assert.ok(packet[6] > up32(legacy.bound(range.minimum, range.maximum, inner, false)), 'unscaled-parent mutant must fail');
    assertSameWordsExceptBound(packet, legacy.packet);
    const { north, west } = domain(plan);
    for (const s of [0, .1, .25, .5, 5, 9.75, 10]) for (const e of [0, .1, .25, .5, 5, 9.75, 10]) {
      assert.equal(fine.sampleHeight(north - s, west + e), legacy.sample(north - s, west + e));
    }
  });
}

test('non-finite uploaded huge radius preserves the physical CPU-only domain', () => {
  const radius = 1e40, fixture = globalFixture(16), plan = fineReliefPlan(0, 0), bytes = fineFixture(plan);
  assert.equal(Math.fround(radius), Infinity);
  const legacy = legacyFactory(fixture, bytes, plan, radius);
  const fine = createFineRelief(fixture.field, bytes, { ...plan, radius }), packet = fine.gpuPacket(radius);
  const range = globalReliefHeightRange(fixture.field, domain(plan));
  assert.equal(roundedDomain(radius, packet[4]), radius + packet[4]);
  assert.equal(packet[6], up32(legacy.bound(range.minimum, range.maximum, roundedDomain(radius, packet[4]))));
  assert.ok(Number.isFinite(packet[6]));
  assertSameWordsExceptBound(packet, legacy.packet);
  assert.equal(fine.sampleHeight(0, 0), legacy.sample(0, 0));
});

for (const [lat, lon] of [[20, 20], [0, 179.99], [84.49, -179.99], [-84.49, 42]]) {
  test(`same heights/words and finite-difference radial-field gradients below L at ${lat}/${lon}`, () => {
    const fixture = globalFixture(720, (x, y) => 100 + 20 * Math.sin(x / 17) + 30 * Math.cos(y / 11));
    const plan = fineReliefPlan(lat, lon), bytes = fineFixture(plan);
    const fine = createFineRelief(fixture.field, bytes, { ...plan, radius: R });
    const legacy = legacyFactory(fixture, bytes, plan), packet = fine.gpuPacket(R);
    assertSameWordsExceptBound(packet, legacy.packet);
    const range = globalReliefHeightRange(fixture.field, domain(plan));
    assert.equal(packet[6], up32(legacy.bound(range.minimum, range.maximum, roundedDomain(R, legacy.packet[4]))));
    const { north, west } = domain(plan), step = 1e-6;
    for (const s of [-.01, 0, .0001, .1, .25, .499, .501, 2.123, 5.137, 9.501, 9.75, 9.9999, 10, 10.01]) {
      for (const e of [-.01, 0, .0001, .1, .25, .499, .501, 3.271, 5.137, 9.75, 9.9999, 10, 10.01]) {
        const phi = north - s, lambda = west + e, h = fine.sampleHeight(phi, lambda);
        assert.equal(h, legacy.sample(phi, lambda));
        assert.equal(fine.sampleHeight(phi, lambda + 360), legacy.sample(phi, lambda + 360));
        const dn = (fine.sampleHeight(phi + step, lambda) - fine.sampleHeight(phi - step, lambda)) / (2 * step * RAD);
        const de = (fine.sampleHeight(phi, lambda + step) - fine.sampleHeight(phi, lambda - step)) / (2 * step * RAD * Math.cos(phi * RAD));
        for (const r of [roundedDomain(R, packet[4]), R + packet[4], R + h, R + packet[5] + 100]) {
          assert.ok(Math.hypot(1, dn / r, de / r) <= packet[6], `gradient ${phi}/${lambda} at radius ${r}`);
        }
      }
    }
  });
}
