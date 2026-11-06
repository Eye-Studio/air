import test from 'node:test';
import assert from 'node:assert/strict';
import { reconstructCapturedFineRelief } from '../tools/captured-fine-relief.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createFineRelief, getOwnedFineReliefTraceSource } from '../engine/terrain/fine-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { appendPointFineTraceDomain } from '../engine/terrain/point-fine-trace-domain.mjs';

const R = 6371000.3;
const bits = p => new Uint32Array(p.buffer, p.byteOffset, p.length);
function fixture(x = 35, y = 12) {
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2,
    new Float32Array([-0, 100, 20, 40, -10, 80, 30, 60])));
  const tiles = [0, 1, 2, 3].map(index => {
    const dx = index % 2 * 300, dy = Math.floor(index / 2) * 300;
    const values = Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) =>
      500 + Math.sin((dx + n % TILE_SIZE) / 30) * 20
        + Math.cos((dy + Math.floor(n / TILE_SIZE)) / 40) * 30);
    values[0] = dx === 0 && dy === 0 ? -0 : values[0];
    return encodeReliefTile({ x: (x + index % 2) % 72, y: y + Math.floor(index / 2),
      values, northPole: 40, southPole: 40 });
  });
  const fine = createFineRelief(base, tiles, { x, y, radius: R });
  const heights = new Float32Array(25).fill(900);
  const point = createPointHeightField(new Uint8Array(heights.buffer), {
    width: 5, height: 5, origin: [0, 25], step: [.01, -.01], grid: 'PixelIsPoint',
    dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: 1 });
  const packet = createPointRelief(fine, point, { radius: R }).gpuPacket(R,
    { bodyCenter: [12, 34, 56], renderOrigin: [123456, -234567, 345678] });
  return { fine, packet };
}

test('real factories recover exact owned fine bytes, overlaps, seam and signed zero', () => {
  for (const x of [35, 71]) {
    const { fine, packet } = fixture(x), before = bits(packet).slice();
    const restored = reconstructCapturedFineRelief(packet, { radius: R });
    assert.deepEqual(bits(restored.gpuPacket(R)), bits(fine.gpuPacket(R)));
    assert.deepEqual(getOwnedFineReliefTraceSource(restored, R), getOwnedFineReliefTraceSource(fine, R));
    assert.equal(getOwnedFineReliefTraceSource({ ...restored }, R), null);
    const extended = appendPointFineTraceDomain(packet, restored, { radius: R });
    for (let i = 0; i < packet.length; i++) {
      if (i !== packet[15] + 37) assert.equal(bits(extended)[i], before[i]);
    }
    assert.deepEqual(bits(packet), before);
    assert.equal(restored.sampleHeight(25, x * 5 - 175), fine.sampleHeight(25, x * 5 - 175));
    packet.fill(0);
    assert.deepEqual(bits(restored.gpuPacket(R)), bits(fine.gpuPacket(R)));
  }
});

test('nonzero-offset logical views work but allocation padding and shared memory reject', () => {
  const { packet, fine } = fixture();
  const storage = new Float32Array(packet.length + 8); storage.set(packet, 4);
  assert.deepEqual(bits(reconstructCapturedFineRelief(storage.subarray(4, -4), { radius: R }).gpuPacket(R)),
    bits(fine.gpuPacket(R)));
  assert.throws(() => reconstructCapturedFineRelief(storage, { radius: R }));
  const padded = new Float32Array(packet.length + 1); padded.set(packet);
  assert.throws(() => reconstructCapturedFineRelief(padded, { radius: R }));
  const shared = new Float32Array(new SharedArrayBuffer(packet.byteLength)); shared.set(packet);
  assert.throws(() => reconstructCapturedFineRelief(shared, { radius: R }), TypeError);
});

test('historical parent bound mismatch rejects unchanged, never clamps or repairs', () => {
  const { packet } = fixture(), d = packet[15];
  packet[d + 3] = Math.fround(packet[d + 3] + .01);
  packet[6] = Math.max(packet[6], packet[d + 3]);
  const before = bits(packet).slice();
  assert.throws(() => reconstructCapturedFineRelief(packet, { radius: R }), /owning bounds mismatch: captured parent bound=.*reconstructed=/);
  assert.deepEqual(bits(packet), before);
});

test('malformed shape, mutated poles/field/envelope and nonphysical radius reject', () => {
  const { packet } = fixture(), d = packet[15];
  for (const [index, value] of [[0, 4], [2, 3], [9, 17], [10, 601], [11, 72],
    [12, 0], [13, 1], [14, 100], [15, d + 1], [7, 123], [8, 123],
    [16, NaN], [packet[9], -9999], [4, 0], [d, 2], [d + 37, 1]]) {
    const invalid = packet.slice(); invalid[index] = value;
    const before = bits(invalid).slice();
    assert.throws(() => reconstructCapturedFineRelief(invalid, { radius: R }), `${index}/${value}`);
    assert.deepEqual(bits(invalid), before);
  }
  for (const radius of [undefined, NaN, Infinity, 99999, '6371000']) {
    assert.throws(() => reconstructCapturedFineRelief(packet, { radius }));
  }
  assert.throws(() => reconstructCapturedFineRelief(Array.from(packet), { radius: R }));
});
