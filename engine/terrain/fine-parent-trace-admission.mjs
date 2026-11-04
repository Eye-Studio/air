import {
  FINE_PARENT_TRACE_TAG, FINE_PARENT_TRACE_VERSION, FINE_PARENT_TRACE_WORDS,
} from './fine-parent-trace-contract.mjs';

/** Classification only: malformed hints still require rejection by admission. */
export function hasFineParentTraceHint(packet) {
  if (packet?.[0] === 1) return packet.length >= 16 && packet[15] !== 0;
  if (packet?.[0] !== 3 && packet?.[0] !== 4) return false;
  const d = packet[15];
  return Number.isInteger(d) && d >= 16 && d + 1 < packet.length
    && packet[d] === 1 && packet[d + 1] !== 0;
}

function outward(value, upward) {
  const f = new Float32Array([value]), bits = new Uint32Array(f.buffer);
  if (upward ? f[0] < value : f[0] > value) {
    if (f[0] === 0) bits[0] = upward ? 1 : 0x80000001;
    else bits[0] += upward === (f[0] > 0) ? 1 : -1;
  }
  return f[0];
}

/** Representation admission only, not ownership or a numerical bound proof. */
export function assertFineParentTraceTrailer(packet, {
  offset, limit = packet.length, parentBound = packet[6],
}) {
  const integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!(packet instanceof Float32Array)
      || typeof SharedArrayBuffer !== 'undefined' && packet.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Fine parent trace Float32Array required');
  }
  const coarseEnd = 16 + packet[2] * packet[3];
  if (!integer(packet[3], 2, 2160) || packet[2] !== 2 * packet[3]
      || packet[1] !== 1 || packet[9] !== coarseEnd || packet[10] !== 602
      || !integer(packet[11], 0, 71) || !integer(packet[12], 1, 33)
      || packet[13] !== .5 || packet[14] !== 10800
      || !integer(offset, 16, packet.length - FINE_PARENT_TRACE_WORDS)
      || offset !== coarseEnd + 602 ** 2 || limit !== offset + FINE_PARENT_TRACE_WORDS
      || !integer(limit, 16, packet.length)
      || !Number.isFinite(parentBound) || parentBound < 1 || parentBound > 10000) {
    throw RangeError('Fine parent trace extent/bound');
  }
  for (let i = offset; i < limit; i++) if (!Number.isFinite(packet[i])) {
    throw RangeError('Fine parent trace nonfinite geometry');
  }
  const t = packet.subarray(offset, limit);
  const radius = Math.hypot(t[4], t[5], t[6]);
  if (t[0] !== FINE_PARENT_TRACE_TAG || t[1] !== FINE_PARENT_TRACE_VERSION
      || t[2] < 1 || t[2] > parentBound || !(t[3] > 0 && t[3] < radius)
      || radius < 99999 || !(t[7] > radius * .5 && t[7] <= radius * 1.000001 + 10001)
      || t[14] !== 0 || t[15] !== 0) {
    throw RangeError('Fine parent trace tag/version/geometry/reserved');
  }
  const west = (packet[11] * 5 - 180) * Math.PI / 180;
  const east = (packet[11] * 5 - 170) * Math.PI / 180;
  const coefficients = [Math.cos(west), -Math.sin(west), -Math.cos(east), Math.sin(east)].map(Math.fround);
  coefficients.push(outward(Math.sin((80 - packet[12] * 5) * Math.PI / 180), false),
    outward(Math.sin((90 - packet[12] * 5) * Math.PI / 180), true));
  if (coefficients.some((v, i) => v !== t[8 + i])) throw RangeError('Fine parent trace geographic coefficients');
  return Object.freeze({ offset, limit, version: t[1], parentBound: t[2], supportRadius: t[3],
    centerX: t[4], centerY: t[5], centerZ: t[6], minimumRadius: t[7] });
}
