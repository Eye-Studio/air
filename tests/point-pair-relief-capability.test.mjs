import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPointPairReliefPacket as admit, assertSinglePointReliefPacket as single,
  selectReliefSourceCapability as select } from '../engine/terrain/relief-source-capability.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

const R = 6371000;
function field(width, height, lon, base) {
  const bytes = new Uint8Array(width * height * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < width * height; i++) view.setFloat32(i * 4, base + i % 5, true);
  return createPointHeightField(bytes, { width, height, origin: [lon, 23.01], step: [.001, -.001],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
}
const overview = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
const values = new Float32Array(TILE_SIZE * TILE_SIZE).fill(110);
const fine = createFineRelief(overview, [0, 1, 2, 3].map(i => encodeReliefTile({
  x: 35 + i % 2, y: 12 + Math.floor(i / 2), values, northPole: 100, southPole: 100,
})), { x: 35, y: 12, radius: R });
const fields = [field(9, 7, 0, 220), field(65, 49, .008, 400)];
const packets = [overview, fine].map(parent => {
  const actor = createPointRelief(parent, fields[0], { radius: R });
  const camera = createPointRelief(parent, fields[1], { radius: R });
  return [actor.gpuPacket(R), composePointReliefCamera(actor, camera, { radius: R, moatCells: 2 }).gpuPacket(R)];
});

test('real producer v3/v4, optional fine602 and unequal camera grid admit without mutation or retained references', () => {
  for (let f = 0; f < packets.length; f++) for (const p of packets[f]) {
    const before = p.slice(), result = admit(p);
    assert.ok(Object.isFrozen(result)); assert.equal(result.hasFine, !!f);
    assert.equal(result.version, p[0]); assert.equal(result.pointCount, p[0] - 2);
    assert.equal(result.pointWidth, 9); assert.equal(result.pointHeight, 7);
    assert.equal(result.floatCount, p.length); assert.deepEqual(p, before);
    if (p[0] === 4) {
      assert.equal(result.cameraPointWidth, 65); assert.equal(result.cameraPointHeight, 49);
      assert.equal(result.cameraDescriptorOffset, p[p[15] + 37]);
    } else assert.equal(result.cameraDescriptorOffset, null);
    const backing = new Float32Array(p.length + 8); backing.set(p, 4);
    assert.deepEqual(admit(backing.subarray(4, p.length + 4)), result);
    const changed = p.slice(); changed[0] = 1;
    assert.equal(result.version, before[0]);
    assert.equal(Object.values(result).some(v => ArrayBuffer.isView(v)), false);
  }
});

test('default selection and old v3 admission unchanged; strict opt-in covers v3/v4 and leaves overview alone', () => {
  for (const group of packets) for (const p of group) {
    assert.equal(select(p), p[0] === 3 ? 'single-point-v3' : 'full');
    assert.equal(select(p, { pointPair: false }), select(p));
    assert.equal(select(p, { pointPair: true }), 'point-pair-v3-v4');
    if (p[0] === 3) {
      const result = admit(p), old = single(p);
      for (const [key, value] of Object.entries(old)) if (key !== 'kind') assert.equal(result[key], value);
    } else assert.throws(() => single(p));
  }
  const p = overview.gpuPacket(R);
  assert.equal(select(p), 'overview-v1'); assert.equal(select(p, { pointPair: true }), 'overview-v1');
  for (const pointPair of [0, 1, null, 'true', [], {}]) assert.throws(() => select(p, { pointPair }), TypeError);
  assert.throws(() => select(p, null), TypeError);
});

test('all descriptor words must be finite; actor/camera links, formats, moat and bounds reject poison', () => {
  for (const group of packets) {
    const p = group[1], d = p[15], c = p[d + 37];
    for (const start of [d, c]) for (let offset = 0; offset < 40; offset++) {
      const q = p.slice(); q[start + offset] = NaN;
      assert.throws(() => admit(q), `${start}:${offset}`);
      assert.equal(select(q, { pointPair: true }), 'full');
    }
    const bad = [[d, 2], [c, 2], [d + 1, 1], [c + 1, 1], [d + 2, d + 40.5], [c + 2, c + 39],
      [d + 3, 0], [c + 3, p[d + 3] + .5], [d + 11, 9.5], [c + 11, 1026], [c + 15, 2],
      [c + 32, 0], [d + 33, 4326], [c + 36, 0], [d + 37, c + 1], [d + 37, c + .5],
      [d + 38, 0], [d + 38, 65], [d + 38, 1.5], [d + 39, 0], [d + 39, p[6] + 1],
      [c + 37, d], [c + 38, 1], [c + 39, 1]];
    for (const [index, value] of bad) {
      const q = p.slice(); q[index] = value;
      assert.throws(() => admit(q), `${index}:${value}`);
    }
    for (const offset of [34, 35]) for (const start of [d, c]) {
      const q = p.slice(); q[start + offset] = 1;
      assert.throws(() => admit(q)); // Summary extensions deliberately require full source.
    }
    for (const moat of [1, 64]) { const q = p.slice(); q[d + 38] = moat; assert.equal(admit(q).version, 4); }
  }
});

test('global, fine and both point payloads obey finite height envelopes, including descriptor-local min/max', () => {
  for (const group of packets) {
    const p = group[1], d = p[15], c = p[d + 37];
    const indices = [16, d - 1, d + 40, c - 1, c + 40, p.length - 1];
    for (const index of indices) for (const value of [NaN, Infinity, -Infinity, p[4] - 1, p[5] + 1]) {
      const q = p.slice(); q[index] = value; assert.throws(() => admit(q));
    }
    for (const start of [d, c]) {
      for (const [offset, value] of [[26, p[4] - 1], [27, p[5] + 1], [26, p[start + 27] + 1],
        [27, p[start + 26] - 1]]) {
        const q = p.slice(); q[start + offset] = value; assert.throws(() => admit(q));
      }
      const q = p.slice(); q[start + 40] = p[4]; // Inside global envelope, outside this point's metadata envelope.
      assert.throws(() => admit(q));
    }
    for (const [index, value] of [[4, -12001], [5, 10001], [6, .5], [7, p[5] + 1], [8, p[4] - 1],
      [2, 16.5], [3, 1], [15, d + .5], [9, p[9] + 1]]) {
      const q = p.slice(); q[index] = value; assert.throws(() => admit(q));
    }
  }
});

test('exact logical packet only: truncation, padding, parent2, reserved metadata and shared storage reject', () => {
  for (const group of packets) for (const p of group) {
    const d = p[15];
    for (const length of [15, d + 39, p.length - 1]) assert.throws(() => admit(p.subarray(0, length)));
    const padded = new Float32Array(p.length + 16); padded.set(p);
    assert.throws(() => admit(padded)); assert.equal(select(padded, { pointPair: true }), 'full');
    for (const index of [d, d + 1, d + 34, d + 35]) {
      const q = p.slice(); q[index] = index === d ? 2 : 1;
      assert.throws(() => admit(q)); assert.equal(select(q, { pointPair: true }), 'full');
    }
    if (typeof SharedArrayBuffer !== 'undefined') {
      const shared = new Float32Array(new SharedArrayBuffer(p.byteLength)); shared.set(p);
      assert.throws(() => admit(shared), TypeError); assert.equal(select(shared, { pointPair: true }), 'full');
    }
  }
  for (const value of [null, [], new Uint32Array(128), {}]) assert.throws(() => admit(value), TypeError);
});

test('unsupported versions and malformed fine metadata select full without suppressing detail', () => {
  for (const version of [0, 1, 2, 5, NaN]) {
    const p = packets[1][1].slice(); p[0] = version;
    assert.throws(() => admit(p)); assert.equal(select(p, { pointPair: true }), 'full');
  }
  const p = packets[1][1];
  for (const [index, value] of [[9, p[9] + 1], [10, 601], [11, 72], [12, .5], [13, .25], [14, 5400]]) {
    const q = p.slice(); q[index] = value; assert.throws(() => admit(q));
  }
  const absent = packets[0][1].slice(); absent[10] = 602;
  assert.throws(() => admit(absent));
});

test('adaptive selects old single-point v3 and strict pair v4, without changing legacy or explicit pair modes', () => {
  for (const group of packets) for (const p of group) {
    assert.equal(select(p, { adaptive: true }), p[0] === 3 ? 'single-point-v3' : 'point-pair-v3-v4');
    assert.equal(select(p, { adaptive: false }), select(p));
    assert.equal(select(p, { pointPair: true, adaptive: false }), 'point-pair-v3-v4');
    for (const index of [p[15], p[15] + 1, p[15] + 34]) {
      const q = p.slice(); q[index] = index === p[15] ? 2 : 1;
      assert.equal(select(q, { adaptive: true }), 'full');
    }
    const padded = new Float32Array(p.length + 4); padded.set(p);
    assert.equal(select(padded, { adaptive: true }), 'full');
  }
  assert.equal(select(overview.gpuPacket(R), { adaptive: true }), 'overview-v1');
  for (const packet of [undefined, null, {}, [], new Float32Array([2]), new Float32Array([5])]) {
    assert.equal(select(packet, { adaptive: true }), 'full');
  }
  const q = packets[0][1].slice(), c = q[q[15] + 37]; q[c + 32] = 0;
  assert.equal(select(q, { adaptive: true }), 'full');
  for (const value of [null, 0, 1, 'true', [], {}]) assert.throws(() => select(q, { adaptive: value }), TypeError);
  for (const packet of [q, overview.gpuPacket(R), undefined]) {
    assert.throws(() => select(packet, { pointPair: true, adaptive: true }), TypeError);
  }
});
