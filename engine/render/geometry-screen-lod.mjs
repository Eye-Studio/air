/** Projection-only admission of externally certified geometric error. This does
 * not manufacture a source error bound from spacing or sampled extrema. */
const bits = new DataView(new ArrayBuffer(8));
function nextUp(value) {
  if (value === Infinity) return value;
  if (value === 0) return Number.MIN_VALUE;
  bits.setFloat64(0, value, true);
  const key = bits.getBigUint64(0, true);
  bits.setBigUint64(0, value > 0 ? key + 1n : key - 1n, true);
  return bits.getFloat64(0, true);
}
const nextDown = value => -nextUp(-value);
export function selectGeometryScreenLod({ cameraBounds, projection, levels, maxPixelError = 1, referenceSource } = {}) {
  const center = cameraBounds?.center, radius = cameraBounds?.radiusMeters;
  if (!Array.isArray(center) || center.length !== 3 || !Array.from(center).every(Number.isFinite)
    || !Number.isFinite(radius) || radius < 0) throw RangeError('Finite metre-based camera-space sphere required');
  const { width, height, scaleX, scaleY, nearMeters } = projection ?? {};
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 32768)
    || ![scaleX, scaleY, nearMeters, maxPixelError].every(Number.isFinite)
    || scaleX === 0 || scaleY === 0 || nearMeters <= 0 || maxPixelError <= 0)
    throw RangeError('Finite projection and pixel budget required');
  if (!Array.isArray(levels) || levels.length < 1 || levels.length > 64)
    throw RangeError('Bounded coarse-to-fine levels required');
  const pixelFactor = nextUp(Math.max(nextUp(width * Math.abs(scaleX)), nextUp(height * Math.abs(scaleY))) / 2);
  const depth = nextDown(center[2] - radius);
  // L1 is an outward arithmetic-only upper bound for transverse L2 distance.
  const transverse = nextUp(nextUp(Math.abs(center[0]) + Math.abs(center[1])) + radius);
  const observations = [];
  const ids = new Set();
  for (const level of Array.from(levels)) {
    if (!level || typeof level.id !== 'string' || !level.id || ids.has(level.id)) throw TypeError('Unique level ids required');
    ids.add(level.id);
    if (level.sourceIdentity !== undefined && level.sourceIdentity !== referenceSource) {
      observations.push({ id: level.id, eligible: false, reason: 'source-generation-mismatch', pixelErrorUpper: null }); continue;
    }
    // Callers must certify the displacement bound for the actual generation;
    // a measured maximum, grid spacing or DEM range is not such a certificate.
    if (level.errorCertified !== true) {
      observations.push({ id: level.id, eligible: false, reason: 'uncertified-error', pixelErrorUpper: null }); continue;
    }
    const error = level.errorBoundMeters;
    if (!Number.isFinite(error) || error < 0) throw RangeError('Certified error must be finite nonnegative metres');
    if (![pixelFactor, depth, transverse].every(Number.isFinite)) {
      observations.push({ id: level.id, eligible: false, reason: 'numeric-range', pixelErrorUpper: null }); continue;
    }
    const denominator = nextDown(depth - error);
    if (!(denominator > nearMeters)) {
      observations.push({ id: level.id, eligible: false, reason: 'near-plane-or-inside', pixelErrorUpper: null }); continue;
    }
    // Depth displacement changes projected position even for an off-axis point.
    // Bounds use the original sphere plus the certified displacement envelope.
    const ratio = error === 0 ? 0 : nextUp(error / denominator);
    const perspective = nextUp(1 + nextUp(transverse / depth));
    if (!Number.isFinite(perspective)) {
      observations.push({ id: level.id, eligible: false, reason: 'numeric-range', pixelErrorUpper: null }); continue;
    }
    const upper = error === 0 ? 0 : nextUp(nextUp(pixelFactor * ratio) * perspective);
    const eligible = Number.isFinite(upper) && upper <= maxPixelError;
    observations.push({ id: level.id, eligible, reason: eligible ? 'within-budget' : 'refine', pixelErrorUpper: Number.isFinite(upper) ? upper : null });
  }
  const selected = observations.find(o => o.eligible);
  return { selectedId: selected?.id ?? null, referenceRequired: !selected,
    reason: selected ? 'screen-error-admitted' : 'refinement-or-certified-bound-required', observations };
}
