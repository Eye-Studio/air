import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, getOwnedFineReliefTraceSource } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { appendPointFineTraceDomain as append } from '../engine/terrain/point-fine-trace-domain.mjs';
import { POINT_FINE_TRACE_DOMAIN_CONTRACT as C } from '../engine/terrain/point-fine-trace-contract.mjs';

function fixture({ radius = 6371000.3, x = 71, y = 1, pointMinimum = -2000, flat = false } = {}) {
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2,
    flat ? new Float32Array(8) : new Float32Array([0, 100, 0, 100, 0, 100, 0, 100])));
  const tiles = [0, 1, 2, 3].map(i => encodeReliefTile({ x: (x + i % 2) % 72,
    y: y + Math.floor(i / 2), northPole: 0, southPole: 0,
    values: new Float32Array(TILE_SIZE ** 2).fill(flat ? 0 : 500) }));
  const fine = createFineRelief(base, tiles, { x, y, radius });
  const samples = new Float32Array(25).fill(pointMinimum);
  samples[0] = -0;
  const field = createPointHeightField(new Uint8Array(samples.buffer), {
    width: 5, height: 5, origin: [x * 5 - 179, 89 - y * 5], step: [.1, -.1],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: 1 });
  const relief = createPointRelief(fine, field, { radius });
  return { radius, x, y, base, tiles, fine, field, relief, packet: relief.gpuPacket(radius) };
}
const bits = a => new Uint32Array(a.buffer, a.byteOffset, a.length);
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice();
const root = (lat, lon, radius) => {
  const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
  return [radius * Math.cos(p) * Math.sin(l), radius * Math.sin(p), radius * Math.cos(p) * Math.cos(l)];
};

test('contract frozen; default bytes unchanged; only d+37 changes, including signed zeros and subarray input', () => {
  assert.ok(Object.isFrozen(C)); assert.ok(Object.isFrozen(C.slots));
  assert.deepEqual([C.tag, C.version, C.words, C.distanceGuard, C.maxRadius], [8388606, 1, 16, 1 / 32768, 2 ** 40]);
  assert.deepEqual(C.slots, { tag: 0, version: 1, parentBound: 2, supportRadius: 3,
    centerX: 4, centerY: 5, centerZ: 6, minimumRadius: 7,
    westPlaneX: 8, westPlaneZ: 9, eastPlaneX: 10, eastPlaneZ: 11,
    southSine: 12, northSine: 13 });
  const f = fixture(), before = bytes(f.packet), fineBefore = bytes(f.fine.gpuPacket(f.radius));
  const storage = new Float32Array(f.packet.length + 4);
  storage.set(f.packet, 2);
  const p = storage.subarray(2, storage.length - 2), d = p[15];
  p[d + 38] = -0; p[d + 39] = -0;
  const snapshot = bytes(p), result = append(p, f.fine, { radius: f.radius });
  assert.equal(result.length, p.length + 16);
  assert.deepEqual(Array.from(bits(p).keys()).filter(i => bits(p)[i] !== bits(result)[i]), [d + 37]);
  assert.equal(result[d + 37], p.length); assert.equal(result[15], d);
  assert.equal(bits(result)[d + 38], 0x80000000);
  assert.equal(bits(result)[d + 39], 0x80000000);
  assert.equal(bits(result)[d + 40], 0x80000000);
  assert.deepEqual(bytes(p), snapshot);
  assert.deepEqual(bytes(f.relief.gpuPacket(f.radius)), before);
  assert.deepEqual(bytes(f.fine.gpuPacket(f.radius)), fineBefore);
  result.fill(0); assert.deepEqual(bytes(p), snapshot);
});

test('rebased frames survive verbatim; geometry remains body-relative', () => {
  const f = fixture(), p = f.relief.gpuPacket(f.radius, {
    bodyCenter: [1e12, -1e12, 1e12], renderOrigin: [1e12 + 100, -1e12 + 200, 1e12 - 300],
  });
  const a = append(p, f.fine, { radius: f.radius }), b = append(f.packet, f.fine, { radius: f.radius });
  const d = p[15];
  assert.deepEqual(bits(a).slice(d + 4, d + 36), bits(p).slice(d + 4, d + 36));
  assert.deepEqual(a.slice(p.length), b.slice(f.packet.length));
});

test('expanded point minimum drives outward radius and coarse slope rescaling', () => {
  const f = fixture({ radius: 100000.003, pointMinimum: -11000 });
  const source = getOwnedFineReliefTraceSource(f.fine, f.radius);
  const t = append(f.packet, f.fine, { radius: f.radius }).slice(f.packet.length);
  const minimum = Math.min(f.radius + f.packet[4], Math.fround(f.radius) + f.packet[4]);
  assert.ok(t[7] <= minimum && t[7] < f.radius + source.minimum);
  const expected = Math.hypot(1, Math.sqrt(source.coarseBound ** 2 - 1)
    * (f.radius + source.coarseMinimum) / t[7]) * 1.0002;
  assert.ok(t[2] >= expected && t[2] - expected <= expected * 2 ** -23);
  assert.ok(t[2] <= f.packet[f.packet[15] + 3]);
  const next = new Float32Array([t[7]]); bits(next)[0]++;
  assert.ok(next[0] > minimum);
});

test('expanded radial domain exceeding the declared parent certificate rejects, never clamps', () => {
  const f = fixture({ radius: 100000.003, x: 35, y: 17, pointMinimum: -11000, flat: true });
  const before = bytes(f.packet);
  assert.throws(() => append(f.packet, f.fine, { radius: f.radius }), /coarse bound exceeds parent bound/);
  assert.deepEqual(bytes(f.packet), before);
});

test('support contains full fine roots across dateline, polar windows and radius scales', () => {
  let witnesses = 0;
  for (const radius of [100000.003, 6371000.3, 1e10 + 513, C.maxRadius]) {
    for (const [x, y] of [[0, 1], [71, 1], [71, 33], [35, 17]]) {
      const f = fixture({ radius, x, y });
      const t = append(f.packet, f.fine, { radius }).slice(f.packet.length);
      const center = Array.from(t.slice(4, 7));
      for (let row = 0; row <= 10; row++) for (let col = 0; col <= 10; col++) {
        const lat = 90 - y * 5 - row, lon = x * 5 - 180 + col;
        const direction = root(lat, lon, 1);
        assert.ok(direction[1] >= t[12] - 1e-14 && direction[1] <= t[13] + 1e-14);
        const plane = Math.max(-t[8] * direction[0] - t[9] * direction[2],
          -t[10] * direction[0] - t[11] * direction[2]);
        assert.ok(plane < C.distanceGuard);
        for (const r of [radius, Math.fround(radius)]) for (const h of [f.packet[4], f.packet[5]]) {
          const p = root(lat, lon, r + h);
          assert.ok(Math.hypot(...p.map((v, i) => v - center[i])) <= t[3]);
          witnesses++;
        }
      }
      assert.deepEqual(Array.from(t.slice(14)), [0, 0]);
    }
  }
  assert.equal(witnesses, 7744);
});

test('unknown/copied ownership, radius mismatch and different owning parent reject without mutation', () => {
  const f = fixture(), before = bytes(f.packet);
  const unowned = createFineRelief({ ...f.base }, f.tiles, { radius: f.radius, x: f.x, y: f.y });
  for (const field of [null, f.base, { ...f.fine }, Object.create(f.fine), unowned,
    fixture({ x: 0, y: 17 }).fine]) {
    assert.throws(() => append(f.packet, field, { radius: f.radius }));
    assert.deepEqual(bytes(f.packet), before);
  }
  assert.throws(() => append(f.packet, f.fine, { radius: f.radius + 1 }), /radius changed/);
  for (const radius of [undefined, NaN, Infinity, 99999, C.maxRadius + 1, '6371000']) {
    assert.throws(() => append(f.packet, f.fine, { radius }));
  }
  assert.throws(() => append(f.packet, f.fine));
  assert.deepEqual(bytes(f.packet), before);
});

test('malformed packets, v4, dual fine, existing metadata and shared buffers fail atomically', () => {
  const f = fixture(), d = f.packet[15];
  for (const [i, v] of [[0, 4], [d, 2], [d + 1, d], [15, d + 1], [15, NaN],
    [d + 2, d + 41], [d + 37, 1], [d + 38, 1], [d + 39, 1],
    [2, 8], [9, 0], [11, 70], [d + 3, f.packet[d + 3] * .99],
    [16, 1], [24, 499], [4, NaN], [d + 4, Infinity]]) {
    const p = f.packet.slice(); p[i] = v; const before = bytes(p);
    assert.throws(() => append(p, f.fine, { radius: f.radius }), `${i}/${v}`);
    assert.deepEqual(bytes(p), before);
  }
  const p = f.packet.slice(); bits(p)[16] = 0x80000000;
  assert.throws(() => append(p, f.fine, { radius: f.radius }), /parent bytes/);
  const extended = append(f.packet, f.fine, { radius: f.radius });
  assert.throws(() => append(extended, f.fine, { radius: f.radius }));
  assert.throws(() => append(extended.subarray(0, f.packet.length), f.fine, { radius: f.radius }));
  const dual = composePointReliefCamera(f.relief,
    createPointRelief(f.fine, fixture({ x: 70 }).field, { radius: f.radius }), { radius: f.radius });
  assert.throws(() => append(dual.gpuPacket(f.radius), f.fine, { radius: f.radius }));
  for (const input of [Array.from(f.packet), new Float64Array(f.packet), f.packet.subarray(0, d),
    new Float32Array(f.packet.length + 1)]) assert.throws(() => append(input, f.fine, { radius: f.radius }));
  if (typeof SharedArrayBuffer !== 'undefined') {
    const shared = new Float32Array(new SharedArrayBuffer(f.packet.byteLength)); shared.set(f.packet);
    assert.throws(() => append(shared, f.fine, { radius: f.radius }), TypeError);
  }
});
