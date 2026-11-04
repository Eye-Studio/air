import { FINE_SIZE } from './fine-relief-layout.mjs';
import {
  FINE_PARENT_TRACE_TAG, FINE_PARENT_TRACE_VERSION, FINE_PARENT_TRACE_WORDS,
  FINE_PARENT_TRACE_DISTANCE_GUARD,
} from './fine-parent-trace-contract.mjs';

function outward(value, upward) {
  const word = new Float32Array([value]);
  const bits = new Uint32Array(word.buffer);
  if (upward ? word[0] < value : word[0] > value) {
    if (word[0] === 0) bits[0] = upward ? 1 : 0x80000001;
    else bits[0] += (upward === (word[0] > 0)) ? 1 : -1;
  }
  return word[0];
}

function validHeader(packet) {
  if (!(packet instanceof Float32Array) || packet.length < 16) return false;
  for (let i = 0; i < 16; i++) if (!Number.isFinite(packet[i])) return false;
  const [enabled, version, width, height, minimum, maximum, bound, north, south] = packet;
  return enabled === 1 && version === 1 && Number.isInteger(height)
    && height >= 2 && height <= 2160 && width === 2 * height
    && minimum >= -12000 && maximum <= 10000 && minimum <= maximum
    && north >= minimum && north <= maximum && south >= minimum && south <= maximum
    && bound >= 1 && bound <= 10000;
}

/**
 * Append candidate metadata only. Invalid inputs throw so callers retain the
 * canonical path. Arrays cannot attest ownership or the radius used to cook
 * them: the eventual producer must supply its own canonical fine/global pair.
 * Header extrema are trusted producer summaries; no redundant height scan.
 */
function append(packet, parent, { radius } = {}, summaryOnly = false, metadataOnly = false) {
  if (!validHeader(packet) || !validHeader(parent)
    || !Number.isFinite(radius) || radius < 100000 || !Number.isFinite(Math.fround(radius))) {
    throw new RangeError('fine parent trace header/radius');
  }
  const offset = 16 + parent[2] * parent[3];
  if (parent.length !== (summaryOnly ? 16 : offset) || parent.subarray(9, 16).some(value => value !== 0)
    || packet.length !== offset + FINE_SIZE ** 2
    || packet[2] !== parent[2] || packet[3] !== parent[3]
    || packet[7] !== parent[7] || packet[8] !== parent[8]
    || packet[4] > parent[4] || packet[5] < parent[5]
    || packet[9] !== offset || packet[10] !== FINE_SIZE
    || !Number.isInteger(packet[11]) || packet[11] < 0 || packet[11] >= 72
    || !Number.isInteger(packet[12]) || packet[12] < 1 || packet[12] > 33
    || packet[13] !== .5 || packet[14] !== 10800 || packet[15] !== 0) {
    throw new RangeError('fine parent trace single-v1/global shape');
  }
  const minimum = Math.min(radius + packet[4], Math.fround(radius) + packet[4]);
  const minimumRadius = outward(minimum, false);
  if (!(minimumRadius > radius * .5)) throw new RangeError('fine parent trace radial domain');
  const parentSlope = Math.sqrt(Math.max(0, parent[6] ** 2 - 1))
    * ((radius + parent[4]) / minimumRadius);
  const parentBound = outward(Math.hypot(1, parentSlope) * 1.0002, true);
  if (!Number.isFinite(parentBound) || parentBound > packet[6]) {
    throw new RangeError('fine parent trace bound exceeds fine bound');
  }
  const latitude = (85 - packet[12] * 5) * Math.PI / 180;
  const longitude = (packet[11] * 5 - 175) * Math.PI / 180;
  const center = [radius * Math.cos(latitude) * Math.sin(longitude),
    radius * Math.sin(latitude), radius * Math.cos(latitude) * Math.cos(longitude)];
  const packedCenter = center.map(Math.fround);
  const centerError = Math.hypot(...center.map((value, i) => value - packedCenter[i]));
  const extent = Math.max(Math.abs(packet[4]), Math.abs(packet[5]),
    Math.abs(parent[4]), Math.abs(parent[5]));
  const support = radius * (10 * Math.PI / 180) + extent + centerError;
  // Engineering padding for downstream F32 distance arithmetic, not a formal
  // universal shader proof. Include body scale, not just the support scale.
  const guard = Math.max(1, radius, support) * FINE_PARENT_TRACE_DISTANCE_GUARD;
  const supportRadius = outward(support + guard, true);
  if (![...packedCenter, supportRadius, minimumRadius].every(Number.isFinite)) {
    throw new RangeError('fine parent trace finite geometry');
  }
  const west = (packet[11] * 5 - 180) * Math.PI / 180;
  const east = (packet[11] * 5 - 170) * Math.PI / 180;
  const planes = [Math.cos(west), -Math.sin(west), -Math.cos(east), Math.sin(east)].map(Math.fround);
  const southSine = outward(Math.sin((80 - packet[12] * 5) * Math.PI / 180), false);
  const northSine = outward(Math.sin((90 - packet[12] * 5) * Math.PI / 180), true);
  const metadata = new Float32Array([FINE_PARENT_TRACE_TAG, FINE_PARENT_TRACE_VERSION, parentBound, supportRadius,
    ...packedCenter, minimumRadius, ...planes, southSine, northSine, 0, 0]);
  if (metadataOnly) return metadata;
  const result = new Float32Array(packet.length + FINE_PARENT_TRACE_WORDS);
  // Byte copying preserves even payload bits and signed zeros in existing data.
  new Uint8Array(result.buffer).set(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength));
  result[15] = packet.length;
  result.set(metadata, packet.length);
  return result;
}

export function appendFineParentTraceBounds(packet, parent, options) {
  return append(packet, parent, options);
}

/** Owned fine producers retain only this 64-byte summary, not duplicate heights. */
export function appendFineParentTraceBoundsFromHeader(packet, parentHeader, options) {
  return append(packet, parentHeader, options, true);
}

export function createFineParentTraceMetadata(packet, parentHeader, options) {
  return append(packet, parentHeader, options, true, true);
}
