import { pointMeridianInputs } from './point-meridian-qualification.mjs';
import { outwardF32 } from './composed-height-interval.mjs';
import { f32Input, f32Add, f32Sub, f32Mul, f32Dot3 } from './relief-f32-ops.mjs';
import { reliefF32Atan2PositiveX } from './relief-atan2-envelope.mjs';

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}

/** Literal longitude operation tree only, including directed rounding and FTZ.
 * No arbitrary cross-expression reassociation, latitude or terrain proof.
 * Callers choose the interval: an accepted trace prefix is NOT a whole root.
 */
export function boundPointMeridianTree(frame, origin, direction, minT, maxT) {
  // Validate before catching unsupported arithmetic; malformed input must throw.
  const { frame: f, origin: ro, direction: rd } = pointMeridianInputs(frame, origin, direction, minT, maxT);
  const intermediate = {};
  const result = (coordinate, reason) => freeze({
    interval: [minT, maxT], coordinate, intermediate, reason,
    operationTreeSupported: coordinate !== null,
    classification: coordinate === null ? 'unresolved'
      : coordinate[1] < 0 ? 'west-no-entry'
      : coordinate[0] > f[7] - 1 ? 'east-no-entry' : 'unresolved-support',
    conditionalTreeNoEntry: coordinate !== null && (coordinate[1] < 0 || coordinate[0] > f[7] - 1),
    scope: 'Only the supplied T interval and literal longitude operation tree; not a whole-root or field proof',
    arbitraryReassociationSupported: false,
    portableWgslCertificate: false, canRejectRay: false, performanceAccepted: false,
  });
  try {
    const scalar = i => f32Input(f[i]);
    // Outward endpoint conversion includes every F32 parameter in the interval.
    const parameter = outwardF32([minT, maxT]);
    const position = ro.map((v, i) => f32Add(f32Input(v), f32Mul(f32Input(rd[i]), parameter)));
    const q = position.map((v, i) => f32Sub(v, scalar(i)));
    const dot = offset => f32Dot3(q, [0, 1, 2].map(i => scalar(offset + i)));
    const x = dot(4), y = dot(8), z = f32Add(scalar(3), dot(12));
    const h = f32Sub(f32Mul(scalar(21), z), f32Mul(scalar(20), y));
    Object.assign(intermediate, { parameter, position, q, x, y, z, h });
    if (h[0] <= 0) return result(null, 'Nonpositive or uncertain horizontal horizon');
    const angle = reliefF32Atan2PositiveX(x, h);
    const coordinate = f32Add(scalar(16), f32Mul(angle, scalar(18)));
    intermediate.angle = angle;
    return result(coordinate, null);
  } catch (error) {
    if (!/^(Relief F32 ops: unsupported|Relief atan2 envelope:)/.test(error.message)) throw error;
    return result(null, error.message);
  }
}

/** Finite interval cover, never a sampler: every leaf bounds its whole interval. */
export function coverPointMeridianTree(frame, origin, direction, minT, maxT,
  { maxLeaves = 64, maxDepth = 12 } = {}) {
  pointMeridianInputs(frame, origin, direction, minT, maxT);
  if (!Number.isSafeInteger(maxLeaves) || maxLeaves < 1 || maxLeaves > 256
      || !Number.isSafeInteger(maxDepth) || maxDepth < 0 || maxDepth > 16) {
    throw RangeError('Bounded cover requires 1..256 leaves and depth 0..16');
  }
  const pending = [{ lo: minT, hi: maxT, depth: 0 }], leaves = [];
  let evaluations = 0;
  while (pending.length) {
    const { lo, hi, depth } = pending.pop();
    const envelope = boundPointMeridianTree(frame, origin, direction, lo, hi);
    evaluations++;
    const mid = lo + (hi - lo) * 0.5;
    if (!envelope.conditionalTreeNoEntry && depth < maxDepth && mid > lo && mid < hi
        && leaves.length + pending.length + 2 <= maxLeaves) {
      pending.push({ lo: mid, hi, depth: depth + 1 }, { lo, hi: mid, depth: depth + 1 });
    } else {
      leaves.push({ depth, envelope });
    }
  }
  return freeze({ interval: [minT, maxT], maxLeaves, maxDepth, evaluations, leaves,
    conditionalTreeNoEntry: leaves.every(leaf => leaf.envelope.conditionalTreeNoEntry),
    unresolvedLeaves: leaves.filter(leaf => !leaf.envelope.conditionalTreeNoEntry).length,
    scope: 'Complete cover of supplied interval under the literal tree only; supplied interval is not independently a root bound',
    arbitraryReassociationSupported: false, portableWgslCertificate: false,
    canRejectRay: false, performanceAccepted: false });
}
