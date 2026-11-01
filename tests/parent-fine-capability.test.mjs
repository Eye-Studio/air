import test from 'node:test';
import assert from 'node:assert/strict';
import { assertParentFineReliefPacket } from '../engine/terrain/parent-fine-capability.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

function produced(x = 71, y = 33) {
  const base = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(-100)));
  const values = new Float32Array(TILE_SIZE ** 2).fill(250);
  const tiles = Array.from({ length: 4 }, (_, i) => encodeReliefTile({
    x: (x + i % 2) % 72, y: y + Math.floor(i / 2), values, northPole: 0, southPole: 0,
  }));
  return createFineRelief(base, tiles, { x, y, radius: 6371000 }).gpuPacket(6371000);
}
const packet = produced();

test('admits actual fine producer version1, exact appended602 grid and geographic extremes', () => {
  for (const p of [packet, produced(0, 1)]) {
    const before = p.slice();
    const result = assertParentFineReliefPacket(p);
    assert.deepEqual(result, { kind: 'parent-fine-v1', version: 1, width: 16, height: 8,
      fineOffset: 144, fineSize: 602, fineX: p[11], fineY: p[12], floatCount: 144 + 602 ** 2 });
    assert.ok(Object.isFrozen(result));
    assert.deepEqual(p, before);
  }
});

test('rejects disabled, unsupported versions, dimensions and producer metadata', () => {
  for (const [at, value] of [[0, 0], [0, 2], [0, 3], [0, 4], [1, 0], [1, .75],
    [2, 15], [2, 4321], [3, 2.5], [3, 2161], [9, 145], [9, 144.5], [10, 601],
    [11, -.5], [11, 72], [11, .5], [12, 0], [12, 34], [12, 1.5],
    [13, 1], [14, 21600], [15, 1], [15, NaN]]) {
    const p = packet.slice(); p[at] = value;
    assert.throws(() => assertParentFineReliefPacket(p), RangeError, `${at}=${value}`);
  }
});

test('rejects no-fine, truncation, padding, second-window and reserved payloads', () => {
  assert.throws(() => assertParentFineReliefPacket(new Float32Array(16)));
  for (const length of [144, packet.length - 1, packet.length + 1, packet.length + 7 + 602 ** 2]) {
    const p = new Float32Array(length); p.set(packet.subarray(0, Math.min(length, packet.length)));
    assert.throws(() => assertParentFineReliefPacket(p), RangeError);
  }
  const overview = packet.slice(0, 144); overview.fill(0, 9, 16);
  assert.throws(() => assertParentFineReliefPacket(overview));
});

test('checks finite header, poles, bound and every coarse/fine height against envelope', () => {
  for (const [at, value] of [[4, -12001], [5, 10001], [4, 251], [6, .99], [6, 10001],
    [7, -101], [8, 251], [4, NaN], [5, Infinity], [6, NaN], [7, Infinity], [8, NaN],
    [16, NaN], [143, Infinity], [144, -101], [packet.length - 1, 251]]) {
    const p = packet.slice(); p[at] = value;
    assert.throws(() => assertParentFineReliefPacket(p), RangeError, `${at}=${value}`);
  }
});

test('rejects nonowned/shared/wrong typed payloads without mutation', () => {
  for (const p of [null, [], new Float64Array(16), new Uint32Array(16), new DataView(new ArrayBuffer(64))]) {
    assert.throws(() => assertParentFineReliefPacket(p), TypeError);
  }
  const backing = new Float32Array(packet.length + 2); backing.set(packet, 1);
  assert.throws(() => assertParentFineReliefPacket(backing.subarray(1, -1)), TypeError);
  assert.throws(() => assertParentFineReliefPacket(backing.subarray(0, packet.length)), TypeError);
  if (typeof SharedArrayBuffer !== 'undefined') {
    const shared = new Float32Array(new SharedArrayBuffer(packet.byteLength)); shared.set(packet);
    assert.throws(() => assertParentFineReliefPacket(shared), TypeError);
  }
  assert.deepEqual(packet, produced());
});
