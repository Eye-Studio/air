/** Geometric admission only: assumes the supplied canonical full BVH root is
 * an enclosure of the current posed character. No shadow, layer-order, hidden
 * radiance or composition correctness follows from this near-side test. */
export function planCharacterBackground({ bvh, uniform, margin = .01 } = {}) {
  if (!(bvh instanceof Float32Array) || !(bvh.buffer instanceof ArrayBuffer)
    || bvh.length < 24 || bvh.length > (262143 * 8 + 131072 * 16)
    || !bvh.every(Number.isFinite)) throw TypeError('Finite nonshared full BVH packet required');
  if (!(uniform instanceof Uint8Array) || !(uniform.buffer instanceof ArrayBuffer)
    || uniform.byteLength < 400 || uniform.byteLength % 16 !== 0)
    throw TypeError('Canonical nonshared uniform byte view required');
  if (!Number.isFinite(margin) || margin < 0) throw RangeError('Nonnegative finite admission margin required');
  const view = new DataView(uniform.buffer, uniform.byteOffset, uniform.byteLength);
  const f = word => view.getFloat32(word * 4, true);
  const nodes = -f(98), base = f(99);
  if (!Number.isInteger(nodes) || nodes < 1 || nodes > 262143 || base !== nodes * 8
    || bvh.length < base + 16 || (bvh.length - base) % 16 !== 0 || (bvh.length - base) / 16 > 131072)
    throw RangeError('Full BVH node/base/triangle extent mismatch');
  if (bvh[3] !== nodes || (nodes > 1 ? bvh[7] !== -1 : bvh[7] !== 0))
    throw RangeError('Full BVH root metadata mismatch');
  const lo = [bvh[0], bvh[1], bvh[2]], hi = [bvh[4], bvh[5], bvh[6]];
  const camera = [f(4), f(5), f(6)], aperture = f(10), focusDistance = f(11);
  if (![...lo, ...hi, ...camera].every(v => Number.isFinite(v) && Math.abs(v) <= 1000)
    || lo.some((v, i) => v > hi[i])) throw RangeError('Dry Lab root/camera domain required');
  if (!Number.isFinite(aperture) || aperture < 0 || !Number.isFinite(focusDistance) || !(focusDistance > 0))
    throw RangeError('Finite nonnegative aperture and positive focus required');
  const right = [f(76), f(77), f(78)], up = [f(80), f(81), f(82)];
  for (const axis of [right, up]) if (!axis.every(v => Number.isFinite(v) && Math.abs(v) <= 1000)
    || !(Math.hypot(...axis) > 0)) throw RangeError('Finite bounded nonzero camera right/up basis required');
  const rightLength = Math.hypot(...right), upLength = Math.hypot(...up);
  const normalizedDot = right.reduce((sum, v, i) => sum + (v / rightLength) * (up[i] / upLength), 0);
  // Canonical getters normalize each axis separately, not orthogonalize them.
  // The 3x2 lens map has singular norm sqrt(1 + abs(dot(R,U))). Outward
  // F64 slack bounds this CPU geometry model, not rounded WGSL normalization.
  const epsilon = 64 * Number.EPSILON;
  const sigmaMax = Math.sqrt(1 + Math.min(1, Math.abs(normalizedDot) + epsilon)) * (1 + epsilon);
  let maxDistance = 0;
  for (let corner = 0; corner < 8; corner++) {
    const delta = camera.map((v, axis) => ((corner >> axis) & 1 ? hi[axis] : lo[axis]) - v);
    const distance = Math.hypot(...delta);
    // Outward F64 slack on bounded subtraction/norm, not a WGSL certificate.
    const slack = 64 * Number.EPSILON * (1 + distance + camera.reduce((s, v) => s + Math.abs(v), 0)
      + lo.reduce((s, v) => s + Math.abs(v), 0) + hi.reduce((s, v) => s + Math.abs(v), 0));
    maxDistance = Math.max(maxDistance, distance + slack);
  }
  const apertureRadius = aperture * .5;
  const lensRadiusBound = apertureRadius * sigmaMax * (1 + epsilon);
  const bound = maxDistance + lensRadiusBound + margin;
  const admitted = Number.isFinite(bound) && bound < focusDistance;
  return Object.freeze({ admitted, reason: admitted ? 'whole-character-strictly-near' : 'focus-contact-or-character-not-wholly-near',
    maxDistance, apertureRadius, lensRadiusBound, margin, focusDistance });
}
