import {composeHeightEnvelope, outwardFloat32Interval} from './height-envelope.mjs';

const UNIT = 2 ** -23, MIN_NORMAL = 2 ** -126, OPERATIONS = 64;
const GAMMA = OPERATIONS * UNIT / (1 - OPERATIONS * UNIT);
const bits = new DataView(new ArrayBuffer(4));

function neighbor(value, upper) {
  if (value === 0) return upper ? 2 ** -149 : -(2 ** -149);
  bits.setFloat32(0, value);
  bits.setUint32(0, bits.getUint32(0) + ((value > 0) === upper ? 1 : -1));
  const result = bits.getFloat32(0);
  if (!Number.isFinite(result)) throw RangeError('Height F32 envelope overflow');
  return result;
}

function weight(range) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite)
    || range[0] < 0 || range[1] > 1 || range[0] > range[1])
    throw RangeError('Height F32 weights must be ordered intervals within [0,1]');
}

/** CPU arithmetic-model candidate for mix(P,A,a)+(C-P)*w*m ONLY.
 * Inputs are F32 heights enclosed by finite intervals within [-12000,12000],
 * and independently certified weight intervals in [0,1]. Endpoints may be F64.
 * Contract supplied from WGSL 2026-11-06, sections 15.7.2-15.7.5: use u=2^-23
 * (either adjacent F32, not nearest-only half-ulp); mix inherits P*(1-a)+A*a.
 * For this linear polynomial, the absolute term scale is S=2|P|+|A|+|C|.
 * gamma64*S budgets <=64 rounding/input steps, including reassociation and
 * no-less-accurate fusion of this polynomial. Flushing adds an absolute
 * reserve: 64*minNormal*max(1,S)/(1-64u), including flushed weight perturbations
 * amplified by height scale. This is deliberately not a relative-output bound:
 * cancellation can leave tiny output after large terms cancel.
 * No smoothstep, coordinate, bilinear, radial/altitude or whole-shader guarantee;
 * their input/weight certificates and error budgets must be established outside.
 * CPU simulations are checks of this bounded model, NOT a WGSL/GPU certificate.
 */
export function boundHeightF32Envelope({parent, actor, camera,
  actorWeight = [0, 1], cameraWeight = [0, 1], actorMask = [0, 1],
} = {}) {
  for (const bound of [parent, actor, camera]) {
    if (!bound || !Number.isFinite(bound.min) || !Number.isFinite(bound.max)
      || bound.min > bound.max || bound.min < -12000 || bound.max > 12000)
      throw RangeError('Height F32 bounds must be ordered and within [-12000,12000]');
  }
  for (const range of [actorWeight, cameraWeight, actorMask]) weight(range);
  // Nonnegative interval product. F64 product rounding/underflow is also covered
  // by the arithmetic reserve, rather than claimed to be exact real arithmetic.
  const product = outwardFloat32Interval(cameraWeight[0] * actorMask[0], cameraWeight[1] * actorMask[1]);
  const reference = composeHeightEnvelope(parent, actor, camera, {
    actorWeight, cameraFactor: [product.min, product.max],
  });
  const abs = bound => Math.max(Math.abs(bound.min), Math.abs(bound.max));
  const scale = 2 * abs(parent) + abs(actor) + abs(camera);
  const flush = OPERATIONS * MIN_NORMAL * Math.max(1, scale) / (1 - OPERATIONS * UNIT);
  const errorReserve = outwardFloat32Interval(0, GAMMA * scale + flush).max;
  const expanded = outwardFloat32Interval(reference.min - errorReserve, reference.max + errorReserve);
  // One additional F32 neighbor covers F64 endpoint calculation discrepancies;
  // the operation/flush reserve, not this neighbor, covers shader arithmetic.
  return Object.freeze({min: neighbor(expanded.min, false), max: neighbor(expanded.max, true),
    reference, errorReserve, arithmeticModel: 'linear-height-f32-64ops-v1', gpuCertified: false});
}
