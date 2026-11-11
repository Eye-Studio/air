import {outwardFloat32Interval} from './height-envelope.mjs';

const U = 2 ** -23, NORMAL = 2 ** -126, EVENTS = 64;
const propagation = 1 / (1 - EVENTS * U), gamma = EVENTS * U * propagation;
const bits = new DataView(new ArrayBuffer(4));

function neighbor(value, upper) {
  if (value === 0) return upper ? 2 ** -149 : -(2 ** -149);
  bits.setFloat32(0, value);
  bits.setUint32(0, bits.getUint32(0) + ((value > 0) === upper ? 1 : -1));
  const result = bits.getFloat32(0);
  if (!Number.isFinite(result)) throw RangeError('Height polynomial overflow');
  return result;
}

function sum(terms) {
  let total = 0, correction = 0;
  for (const term of terms) {
    const next = total + term;
    correction += Math.abs(total) >= Math.abs(term) ? (total - next) + term : (term - next) + total;
    total = next;
  }
  return total + correction;
}

/** Experimental CPU model of mix(P,A,a)+(C-P)*w*m, NOT clipped weights.
 * Source heights are F32 values enclosed by physical [-12000,12000] intervals;
 * weight intervals enclose actual source values in [-.25,1.25]. F64 endpoints
 * are allowed. All 64 multiaffine corners use compensated F64 term summation.
 * S=|P|(1+|a|+|w||m|)+|A||a|+|C||w||m| bounds absolute expanded terms.
 * gamma64*S uses adjacent-round u=2^-23, not nearest-only half-ulp.
 * FTZ cannot use weighted S alone: a flushed w*m can subsequently multiply C.
 * B=max(1,2|P|+|A|+|C|); K=(1+|a|)(1+|w|)(1+|m|) bounds input/partial-product
 * flush amplification through remaining factors, additions and variable reuse.
 * Reserve 64*minNormal*B*K/(1-64u) covers <=64 input/output flush events along
 * this declared polynomial graph. Canonical form has 8 arithmetic operations;
 * the five-term expansion has 10. Counting operand-input and output FTZ checks
 * plus rounding and six source inputs gives <=46 events; tested FMA variants
 * also stay below 64. No arbitrary extra cancelling terms/rescalings admitted.
 * Final outward F32 endpoints plus one neighbor cover host F64 corner slack;
 * reference products are host F64, not exact rational arithmetic. Coordinates,
 * smoothstep and bilinear input certificates are separate. No GPU certificate.
 */
export function boundHeightPolynomial({parent, actor, camera, actorWeight, cameraWeight, actorMask} = {}) {
  const heights = [parent, actor, camera].map(b => ({min: b?.min, max: b?.max}));
  for (const b of heights) {
    if (!Number.isFinite(b.min) || !Number.isFinite(b.max) || b.min > b.max || b.min < -12000 || b.max > 12000)
      throw RangeError('Height polynomial requires physical ordered height intervals');
  }
  const weights = [actorWeight, cameraWeight, actorMask].map(range => {
    if (!Array.isArray(range) || range.length !== 2) throw RangeError('Height polynomial requires weight intervals');
    const copy = Array.from(range);
    if (!copy.every(Number.isFinite) || copy[0] > copy[1] || copy[0] < -.25 || copy[1] > 1.25)
      throw RangeError('Height polynomial weights must be within [-.25,1.25]');
    return copy;
  });
  let min = Infinity, max = -Infinity;
  for (const p of [heights[0].min, heights[0].max]) for (const a of [heights[1].min, heights[1].max])
    for (const c of [heights[2].min, heights[2].max]) for (const alpha of weights[0])
      for (const w of weights[1]) for (const m of weights[2]) {
        // Expanded terms preserve small residuals instead of first cancelling
        // C-P or forming the rounded coefficient 1-a-w*m.
        const h = sum([p, -p * alpha, a * alpha, (c * w) * m, -(p * w) * m]);
        min = Math.min(min, h); max = Math.max(max, h);
      }
  const reference = outwardFloat32Interval(min, max);
  const magnitude = b => Math.max(Math.abs(b.min), Math.abs(b.max));
  const [p, a, c] = heights.map(magnitude), [alpha, w, m] = weights.map(r => Math.max(Math.abs(r[0]), Math.abs(r[1])));
  const scale = p * (1 + alpha + w * m) + a * alpha + c * w * m;
  const flushScale = Math.max(1, 2 * p + a + c) * (1 + alpha) * (1 + w) * (1 + m);
  const errorReserve = outwardFloat32Interval(0, gamma * scale + EVENTS * NORMAL * flushScale * propagation).max;
  const expanded = outwardFloat32Interval(reference.min - errorReserve, reference.max + errorReserve);
  return Object.freeze({min: neighbor(expanded.min, false), max: neighbor(expanded.max, true),
    reference, errorReserve, arithmeticModel: 'height-polynomial-f32-64events-v1', gpuCertified: false});
}
