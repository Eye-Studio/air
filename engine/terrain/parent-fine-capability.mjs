import { FINE_SIZE } from './fine-relief.mjs';

/** Exact logical createFineRelief packet admission, not ownership transfer.
 * Caller must retain stable upload bytes and publish the matching source cohort
 * atomically. The producer, not this radius-independent check, certifies slope.
 * GPU allocation padding is deliberately excluded from this CPU contract.
 */
export function assertParentFineReliefPacket(packet) {
  if (!(packet instanceof Float32Array)
      || !(packet.buffer instanceof ArrayBuffer)
      || packet.byteOffset !== 0 || packet.byteLength !== packet.buffer.byteLength) {
    throw TypeError('Owned full-buffer Float32Array parent-fine packet required');
  }
  if (packet.length < 16 || packet[0] !== 1 || packet[1] !== 1) {
    throw RangeError('Enabled version1 parent-fine packet required');
  }
  const width = packet[2], height = packet[3];
  const integer = (value, lo, hi) => Number.isInteger(value) && value >= lo && value <= hi;
  if (!integer(width, 2, 4320) || !integer(height, 2, 2160) || width !== 2 * height) {
    throw RangeError('Parent-fine global dimensions');
  }
  const fineOffset = 16 + width * height;
  if (packet.length !== fineOffset + FINE_SIZE * FINE_SIZE
      || packet[9] !== fineOffset || packet[10] !== FINE_SIZE
      || !integer(packet[11], 0, 71) || !integer(packet[12], 1, 33)
      || packet[13] !== .5 || packet[14] !== 10800 || packet[15] !== 0) {
    throw RangeError('Parent-fine exact payload/metadata');
  }
  const minimum = packet[4], maximum = packet[5], bound = packet[6];
  if (![minimum, maximum, bound, packet[7], packet[8]].every(Number.isFinite)
      || minimum < -12000 || maximum > 10000 || maximum < minimum
      || bound < 1 || bound > 10000
      || packet[7] < minimum || packet[7] > maximum
      || packet[8] < minimum || packet[8] > maximum) {
    throw RangeError('Parent-fine elevation envelope/bound');
  }
  for (let i = 16; i < packet.length; i++) {
    if (!Number.isFinite(packet[i]) || packet[i] < minimum || packet[i] > maximum) {
      throw RangeError('Parent-fine elevation outside declared envelope');
    }
  }
  return Object.freeze({ kind: 'parent-fine-v1', version: 1, width, height,
    fineOffset, fineSize: FINE_SIZE, fineX: packet[11], fineY: packet[12],
    floatCount: packet.length });
}
