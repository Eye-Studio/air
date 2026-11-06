import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_CELLS, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createFineRelief, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { assertSinglePointReliefPacket } from '../engine/terrain/relief-source-capability.mjs';

/** Reconstruct an owned fine parent, not point provenance or capture authenticity.
 * Input must be the exact logical packet, without GPU allocation padding.
 */
export function reconstructCapturedFineRelief(packet, { radius } = {}) {
  if (!Number.isFinite(radius) || radius < 100000) throw RangeError('Captured fine physical radius');
  const shape = assertSinglePointReliefPacket(packet);
  if (!shape.hasFine || shape.width !== 2 * shape.height) {
    throw RangeError('Captured fine requires a single fine/global 2:1 parent');
  }
  const offset = packet[9], x = packet[11], y = packet[12];
  const base = decodeGlobalRelief(encodeGlobalRelief(shape.width, shape.height,
    packet.subarray(16, offset)));
  // The stitched grid retains both overlap columns/rows, so each original tile
  // is an exact 302-square window starting at a multiple of 300.
  const tiles = [0, 1, 2, 3].map(index => {
    const dx = (index % 2) * TILE_CELLS, dy = Math.floor(index / 2) * TILE_CELLS;
    const values = new Float32Array(TILE_SIZE * TILE_SIZE);
    for (let row = 0; row < TILE_SIZE; row++) {
      const start = offset + (dy + row) * FINE_SIZE + dx;
      values.set(packet.subarray(start, start + TILE_SIZE), row * TILE_SIZE);
    }
    return encodeReliefTile({ x: (x + index % 2) % 72, y: y + Math.floor(index / 2),
      values, northPole: packet[7], southPole: packet[8] });
  });
  const fine = createFineRelief(base, tiles, { x, y, radius });
  const parent = fine.gpuPacket(radius), d = shape.descriptorOffset;
  // Point composition replaces these header words; the original fine bound is
  // retained in d+3. Never repair a historical bound to fit today's producer.
  if (parent.length !== d || packet[d + 3] !== parent[6]
      || packet[4] > parent[4] || packet[5] < parent[5]) {
    throw RangeError(`Captured fine owning bounds mismatch: captured parent bound=${packet[d + 3]}, reconstructed=${parent[6]}; captured envelope=[${packet[4]},${packet[5]}], reconstructed=[${parent[4]},${parent[5]}]`);
  }
  const capturedBits = new Uint32Array(packet.buffer, packet.byteOffset, packet.length);
  const parentBits = new Uint32Array(parent.buffer, parent.byteOffset, parent.length);
  for (let i = 0; i < d; i++) {
    if (i === 0 || i === 4 || i === 5 || i === 6 || i === 15) continue;
    if (capturedBits[i] !== parentBits[i]) {
      throw RangeError(`Captured fine owning prefix mismatch at word ${i}`);
    }
  }
  return fine;
}
