import { createBernsteinPatch, addBernsteinPatches, multiplyBernsteinPatches, scaleBernsteinPatch,
  evaluateBernsteinPatch, boundBernsteinPatch } from './bernstein-patch.mjs';

function data(value, name) {
  const d = value && Object.getOwnPropertyDescriptor(value, name);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError('Height blend own data property: ' + name);
  return d.value;
}

export function createBilinearHeightPatch(corners) {
  if (!Array.isArray(corners) || corners.length !== 4) throw TypeError('Height patch four corners required');
  return createBernsteinPatch({ degreeX: 1, degreeY: 1, coefficients: Array.from({ length: 4 }, (_, i) => data(corners, String(i))) });
}

// A fragment must not cross clamp/min/source-cell breakpoints. The caller
// partitions there FIRST; fitting sampled black-box weights is not a bound.
function weightCoefficients(specification) {
  if (typeof specification === 'number') {
    if (!Number.isFinite(specification) || specification < 0 || specification > 1) throw RangeError('Constant height weight');
    return [specification];
  }
  const a = data(specification, 'start'), b = data(specification, 'end');
  if (![a, b].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))
    throw RangeError('Smoothstep fragment endpoints in [0,1] required');
  const smooth = t => t * t * (3 - 2 * t), derivative = t => 6 * t * (1 - t), delta = b - a;
  return [smooth(a), smooth(a) + delta / 3 * derivative(a), smooth(b) - delta / 3 * derivative(b), smooth(b)];
}

/** Exact-arithmetic tensor polynomial of parent+(detail-parent)*wx*wy on ONE
 * source-aligned fragment. Models smoothstep rectangular blends, not radial
 * camera moats, GPU point projection, crossing grid knots or f32 arithmetic.
 */
export function composeSmoothstepHeightPatch({ parent, detail, weightX = 1, weightY = 1 } = {}) {
  const x = weightCoefficients(weightX), y = weightCoefficients(weightY);
  const weight = createBernsteinPatch({ degreeX: x.length - 1, degreeY: y.length - 1,
    coefficients: y.flatMap(b => x.map(a => a * b)) });
  return addBernsteinPatches(parent, multiplyBernsteinPatches(addBernsteinPatches(detail,
    scaleBernsteinPatch(parent, -1)), weight));
}

/** Uniform residual against the corner bilinear interpolant, not total height
 * variation. Bernstein's convex hull encloses every interior value in exact
 * arithmetic. Floating allowances are heuristic and never GPU admission.
 */
export function boundHeightPatchInterpolation(patch) {
  patch = createBernsteinPatch(patch);
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => evaluateBernsteinPatch(patch, x, y));
  const coarse = createBilinearHeightPatch(corners);
  const residual = addBernsteinPatches(patch, scaleBernsteinPatch(coarse, -1));
  const enclosure = boundBernsteinPatch(residual), heights = boundBernsteinPatch(patch);
  const scale = Math.max(1, ...patch.coefficients.map(Math.abs), ...corners.map(Math.abs));
  const allowance = Math.max(4096 * Number.EPSILON * scale, enclosure.arithmeticAllowanceMeters, heights.arithmeticAllowanceMeters);
  const heightErrorMeters = Math.max(Math.abs(enclosure.minimum), Math.abs(enclosure.maximum)) + allowance;
  const minimumHeight = heights.minimum - allowance, maximumHeight = heights.maximum + allowance;
  if (![heightErrorMeters, minimumHeight, maximumHeight].every(Number.isFinite)) throw RangeError('Height interpolation bound overflow');
  return Object.freeze({ heightErrorMeters, coarseCorners: Object.freeze(corners),
    minimumHeight, maximumHeight,
    residualMinimum: enclosure.minimum, residualMaximum: enclosure.maximum,
    arithmeticAllowanceMeters: allowance, arithmeticCertified: false, gpuAdmitted: false,
    scope: 'One source-aligned polynomial fragment; not a whole composed world or GPU/source correspondence certificate' });
}
