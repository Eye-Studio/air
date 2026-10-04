import { encloseLiquidVisibleVolume, validateLiquidVolumeClipPlanes } from './surface-volume.mjs';
import { validateLiquidGlassDomain } from './glass-volume-domain.mjs';

function nextFloat32(value) {
  if (value === 0) return 2 ** -149;
  const floats = new Float32Array([value]), words = new Uint32Array(floats.buffer);
  words[0] += value > 0 ? 1 : -1;
  return floats[0];
}

function inwardSum(a, b, lower) {
  const sum = a + b, virtualB = sum - a;
  const error = (a - (sum - virtualB)) + (b - virtualB);
  if ((lower && error > 0) || (!lower && error < 0)) {
    const bits = new DataView(new ArrayBuffer(8)); bits.setFloat64(0, sum);
    bits.setBigUint64(0, bits.getBigUint64(0) + ((sum > 0) === lower ? 1n : -1n));
    return bits.getFloat64(0);
  }
  return sum;
}

/** Offline single-component geometric calibration, not a per-frame GPU solver.
 * Acceptance encloses the entire occupied volume in the requested mass window.
 * Refuses field-boundary leakage and unresolved mass windows. Even work-limited
 * oracle bounds may certify the caller's wider tolerance; no point estimate or
 * false oracle-convergence claim is returned.
 * Does not mutate particle motion or the caller's field.
 */
export function calibrateLiquidSurfaceVolume(field, { targetVolumeM3,
  absoluteToleranceM3, maxIterations = 32, oracle = {}, clipPlanes = [], glass = null } = {}) {
  if (!Number.isFinite(targetVolumeM3) || !(targetVolumeM3 > 0)
    || !Number.isFinite(absoluteToleranceM3) || !(absoluteToleranceM3 > 0 && absoluteToleranceM3 < targetVolumeM3)
    || !Number.isFinite(targetVolumeM3 + absoluteToleranceM3) || !(absoluteToleranceM3 * .25 > 0)
    || !Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 64) {
    throw new RangeError('invalid surface volume target, tolerance or iteration budget');
  }
  const fixedPlanes = validateLiquidVolumeClipPlanes(clipPlanes);
  const fixedGlass = validateLiquidGlassDomain(glass);
  if (!(field instanceof Float32Array) || field.length < 32 || field.length > 32 + 1048576 * 4
    || !field.every(Number.isFinite)) throw new TypeError('bounded finite geometric field required');
  const [nx, ny, nz] = field.slice(2, 5), count = nx * ny * nz;
  if ([nx, ny, nz].some(n => !Number.isInteger(n) || n < 2 || n > 1024)
    || count > 1048576 || field.length !== 32 + count * 4) throw new RangeError('calibration requires exact dense field extent');
  const copy = new Float32Array(field);
  let maximum = -Infinity, boundaryMaximum = -Infinity;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const value = field[32 + ((z * ny + y) * nx + x) * 4];
    maximum = Math.max(maximum, value);
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) {
      boundaryMaximum = Math.max(boundaryMaximum, value);
    }
  }
  let low = nextFloat32(boundaryMaximum), high = maximum, evaluations = 0;
  let last;
  const evaluate = isoLevel => {
    copy[5] = isoLevel;
    // Callers may bound work, but cannot replace the requested oracle accuracy.
    const bounds = encloseLiquidVisibleVolume(copy, { ...oracle, clipPlanes: fixedPlanes, glass:fixedGlass,
      absoluteToleranceM3: absoluteToleranceM3 * .25 });
    evaluations++;
    last = { isoLevel, ...bounds };
    return last;
  };
  const lowerTarget = inwardSum(targetVolumeM3, -absoluteToleranceM3, true);
  const upperTarget = inwardSum(targetVolumeM3, absoluteToleranceM3, false);
  const accepted = r => r.lowerVolumeM3 >= lowerTarget && r.upperVolumeM3 <= upperTarget;
  const result = (ok, reason, record = last) => Object.freeze({ accepted: ok, reason,
    targetVolumeM3, absoluteToleranceM3, evaluations, boundaryMaximum,
    ...(record ?? {}), acceptanceWindow: Object.freeze([lowerTarget, upperTarget]),
    bracket: Object.freeze([low, high]) });
  // Validate the complete lattice even if it has no admissible closed surface.
  evaluate(high);
  if (!Number.isFinite(low) || low >= high) return result(false, 'no-closed-surface');
  const capacity = evaluate(low);
  if (accepted(capacity)) return result(true, null, capacity);
  if (capacity.upperVolumeM3 < lowerTarget) return result(false, 'closed-domain-capacity');
  if (!(capacity.lowerVolumeM3 > targetVolumeM3)) return result(false, 'volume-uncertainty');
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const midpoint = Math.fround(low * .5 + high * .5);
    if (!(midpoint > low && midpoint < high)) return result(false, 'threshold-resolution');
    const r = evaluate(midpoint);
    if (accepted(r)) return result(true, null, r);
    // V(iso) is non-increasing. Only certified disjoint intervals may update
    // the bracket; never use the midpoint of an uncertain volume estimate.
    if (r.lowerVolumeM3 > targetVolumeM3) low = midpoint;
    else if (r.upperVolumeM3 < targetVolumeM3) high = midpoint;
    else return result(false, 'volume-uncertainty');
  }
  return result(false, 'iterations');
}
