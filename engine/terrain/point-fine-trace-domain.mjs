import { getOwnedFineReliefTraceSource, FINE_SIZE } from './fine-relief.mjs';
import { assertSinglePointReliefPacket } from './relief-source-capability.mjs';

import {
  POINT_FINE_TRACE_TAG, POINT_FINE_TRACE_VERSION, POINT_FINE_TRACE_WORDS,
  POINT_FINE_TRACE_DISTANCE_GUARD, POINT_FINE_TRACE_MAX_RADIUS,
} from './point-fine-trace-contract.mjs';

function outward(value, upward) {
  const word = new Float32Array([value]);
  const bits = new Uint32Array(word.buffer);
  if (upward ? word[0] < value : word[0] > value) {
    if (word[0] === 0) bits[0] = upward ? 1 : 0x80000001;
    else bits[0] += (upward === (word[0] > 0)) ? 1 : -1;
  }
  return word[0];
}

/** Explicit CPU-only certificate. No runtime consumer or shader admission implied. */
export function appendPointFineTraceDomain(packet, fineField, { radius } = {}) {
  if (!Number.isFinite(radius) || radius < 100000 || radius > POINT_FINE_TRACE_MAX_RADIUS) {
    throw RangeError('point fine trace radius');
  }
  const shape = assertSinglePointReliefPacket(packet);
  const source = getOwnedFineReliefTraceSource(fineField, radius);
  if (!source) throw RangeError('point fine trace requires exact owned fine field');
  const fine = fineField.gpuPacket(radius), d = shape.descriptorOffset;
  if (!(fine instanceof Float32Array)
      || typeof SharedArrayBuffer !== 'undefined' && fine.buffer instanceof SharedArrayBuffer
      || !shape.hasFine || fine.length !== d || fine[0] !== 1 || fine[15] !== 0
      || fine[9] !== 16 + fine[2] * fine[3] || fine[10] !== FINE_SIZE
      || fine[11] !== source.x || fine[12] !== source.y
      || fine[4] !== source.minimum || fine[5] !== source.maximum || fine[6] !== source.bound
      || packet[d + 3] !== fine[6] || packet[4] > fine[4] || packet[5] < fine[5]) {
    throw RangeError('point fine trace owning parent shape/bounds');
  }
  const inputBits = new Uint32Array(packet.buffer, packet.byteOffset, packet.length);
  const fineBits = new Uint32Array(fine.buffer, fine.byteOffset, fine.length);
  for (let i = 0; i < d; i++) {
    if (i === 0 || i === 4 || i === 5 || i === 6 || i === 15) continue;
    if (inputBits[i] !== fineBits[i]) throw RangeError('point fine trace owning parent bytes');
  }
  const minimumRadius = outward(Math.min(radius + packet[4], Math.fround(radius) + packet[4]), false);
  if (!(minimumRadius > radius * .5)) throw RangeError('point fine trace radial domain');
  const slope = Math.sqrt(Math.max(0, source.coarseBound ** 2 - 1))
    * ((radius + source.coarseMinimum) / minimumRadius);
  const coarseBound = outward(Math.hypot(1, slope) * 1.0002, true);
  if (!Number.isFinite(coarseBound) || coarseBound > packet[d + 3]) {
    throw RangeError('point fine trace coarse bound exceeds parent bound');
  }
  const rad = Math.PI / 180;
  const latitude = (85 - source.y * 5) * rad, longitude = (source.x * 5 - 175) * rad;
  const center = [radius * Math.cos(latitude) * Math.sin(longitude), radius * Math.sin(latitude),
    radius * Math.cos(latitude) * Math.cos(longitude)];
  const packedCenter = center.map(Math.fround);
  const centerError = Math.hypot(...center.map((value, i) => value - packedCenter[i]));
  const extent = Math.max(Math.abs(packet[4]), Math.abs(packet[5]),
    Math.abs(source.coarseMinimum), Math.abs(source.coarseMaximum));
  const support = radius * (10 * rad) + extent + centerError;
  // Engineering F32 padding includes body scale, not only support scale.
  const supportRadius = outward(support + Math.max(1, radius, support) * POINT_FINE_TRACE_DISTANCE_GUARD, true);
  const west = (source.x * 5 - 180) * rad, east = (source.x * 5 - 170) * rad;
  const trailer = new Float32Array([POINT_FINE_TRACE_TAG, POINT_FINE_TRACE_VERSION,
    coarseBound, supportRadius, ...packedCenter, minimumRadius,
    Math.cos(west), -Math.sin(west), -Math.cos(east), Math.sin(east),
    outward(Math.sin((80 - source.y * 5) * rad), false),
    outward(Math.sin((90 - source.y * 5) * rad), true), 0, 0]);
  if (!trailer.every(Number.isFinite) || !(supportRadius > 0 && supportRadius < radius)
      || Math.fround(packet.length) !== packet.length) throw RangeError('point fine trace finite geometry/pointer');
  const result = new Float32Array(packet.length + POINT_FINE_TRACE_WORDS);
  new Uint8Array(result.buffer).set(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength));
  result[d + 37] = packet.length;
  result.set(trailer, packet.length);
  return result;
}
