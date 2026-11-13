import * as f from './f32-coordinate-interval.mjs';
import {boundSmoothstepPolynomial} from './smoothstep-polynomial-envelope.mjs';

const zero = Object.freeze({min: 0, max: 0});
const one = Object.freeze({min: 1, max: 1});
const finiteBounds = b => b && Number.isFinite(b.min) && Number.isFinite(b.max) && b.min <= b.max;
const unknown = reason => Object.freeze({status: 'unknown', reason, gpuCertified: false});
const bounded = mask => Object.freeze({status: 'bounded', mask,
  compositionAdmissible: mask.min >= 0 && mask.max <= 1, gpuCertified: false});

function outside(coordinate, last, moat) {
  // Every admitted coordinate is inside this axis: its exact max chain is zero.
  if (coordinate.min >= 0 && coordinate.max <= last) return zero;
  const negative = f.interval(-coordinate.max, -coordinate.min);
  const beyond = f.sub(coordinate, f.interval(last, last));
  return f.interval(Math.min(moat, Math.max(negative.min, beyond.min, 0)),
    Math.min(moat, Math.max(negative.max, beyond.max, 0)));
}

function length2(x, y) {
  const v = [x, y, zero], squared = f.dot3(v, v);
  // Repeated operands are squares, not independent signed products. Their sum
  // is nonnegative in this source graph; internal FTZ alternatives include zero.
  const q = f.interval(Math.max(0, squared.min), Math.max(0, squared.max));
  if (q.max === 0) return zero;
  if (q.min > 0) return f.sqrt(q);
  // sqrt's supported domain excludes zero. Use monotonic upper sqrt, union
  // zero, and let unsupported upper domains fail closed through RangeError.
  const upper = f.sqrt(f.interval(q.max, q.max));
  return f.interval(0, upper.max);
}

/** CPU candidate for globalReliefPointActorMask's captured operation graph:
 * outside=min(max(max(-coordinate,coordinate-last),0),moat);
 * mask=smoothstep(0,moat,length(outside)). Dimensions are 3..1025 and moat is
 * the producer's finite F32 INTEGER range [1,64], not a grid half-size limit.
 * Coordinates must already enclose the actual coordinate calculation. This
 * does not compute coordinates, certify geography, or infer terrain visibility.
 * The dot/sqrt/div helpers retain their declared operation-model limits;
 * zero-inclusive length bounds are not passed to strictly positive sqrt.
 * Only certified clamped t=0/1 yields exact endpoint masks. The final polynomial
 * is never clipped: possible overshoot blocks scalar composition admission.
 * No runtime registration or universal WGSL/GPU certification is implied.
 */
export function boundPointActorMask({coordinates, width, height, moatCells,tightSmoothstep=false} = {}) {
  if(typeof tightSmoothstep!=='boolean')throw TypeError('Tight smoothstep policy must be boolean');
  if (![width, height].every(n => Number.isSafeInteger(n) && n >= 3 && n <= 1025)
    || !Number.isFinite(moatCells) || Math.fround(moatCells) !== moatCells
    || !Number.isInteger(moatCells) || moatCells < 1 || moatCells > 64)
    throw RangeError('Point dimensions and producer-domain F32 moat required');
  if (coordinates?.status === 'unknown') return unknown('Coordinate envelope unknown: ' + (coordinates.reason ?? 'unsupported'));
  if (coordinates?.status !== 'bounded' || !finiteBounds(coordinates.x) || !finiteBounds(coordinates.y))
    throw RangeError('Bounded finite coordinate intervals required');
  try {
    const x = f.interval(coordinates.x.min, coordinates.x.max), y = f.interval(coordinates.y.min, coordinates.y.max);
    const lastX = width - 1, lastY = height - 1;
    if (x.min >= 0 && x.max <= lastX && y.min >= 0 && y.max <= lastY) return bounded(zero);
    const distance = length2(outside(x, lastX, moatCells), outside(y, lastY, moatCells));
    if (distance === zero) return bounded(zero);
    const quotient = f.div(distance, f.interval(moatCells, moatCells));
    if (quotient.min >= 1) return bounded(one);
    if (quotient.max <= 0) return bounded(zero);
    const t = f.interval(Math.max(0, quotient.min), Math.min(1, quotient.max));
    if(tightSmoothstep)return bounded(boundSmoothstepPolynomial(t));
    const mask = f.mul(f.mul(t, t), f.sub(f.interval(3, 3), f.mul(f.interval(2, 2), t)));
    return bounded(mask);
  } catch (error) {
    if (error instanceof RangeError) return unknown(error.message);
    throw error;
  }
}
