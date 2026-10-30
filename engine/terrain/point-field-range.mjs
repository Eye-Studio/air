// CPU enclosure producer only. Inputs must already enclose all sampled values
// over the same spatial domain; this does not certify projection or ray support.
const scratch = new Float32Array(1);
const words = new Uint32Array(scratch.buffer);
const MIN_NORMAL = 2 ** -126;
const UNIT_ROUNDOFF = 2 ** -24;
const MIX_ERROR = 8 * UNIT_ROUNDOFF / (1 - 8 * UNIT_ROUNDOFF);

function adjacent(value, upward) {
  scratch[0] = value;
  if (scratch[0] === 0) return upward ? 2 ** -149 : -(2 ** -149);
  words[0] += (scratch[0] > 0) === upward ? 1 : -1;
  return scratch[0];
}

function enclose(low, high) {
  const a = adjacent(Math.fround(low), false), b = adjacent(Math.fround(high), true);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw RangeError('range overflow');
  // Include implementations which flush a subnormal result to zero.
  return Object.freeze([a > 0 && a < MIN_NORMAL ? 0 : a,
    b < 0 && b > -MIN_NORMAL ? 0 : b]);
}

function input(value, name, weight = false) {
  if (!Array.isArray(value) || value.length !== 2
    || !Object.hasOwn(value, 0) || !Object.hasOwn(value, 1)
    || [value[0], value[1]].some(x => !Number.isFinite(x) || Math.fround(x) !== x || Math.abs(x) > 2 ** 100)
    || value[0] > value[1] || weight && (value[0] < 0 || value[1] > 1)) {
    throw RangeError(`${name} must be an ordered f32 ${weight ? 'weight ' : ''}range within 2^100`);
  }
  // A subnormal operand can flush BEFORE multiplication by a large normal.
  // Expanding only subnormal results would miss that normal-sized difference.
  return [value[0] > 0 && value[0] < MIN_NORMAL ? 0 : value[0],
    value[1] < 0 && value[1] > -MIN_NORMAL ? 0 : value[1]];
}

function add(a, b) { return enclose(a[0] + b[0], a[1] + b[1]); }
function subtract(a, b) { return enclose(a[0] - b[1], a[1] - b[0]); }
function multiply(a, b) {
  const products = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return enclose(Math.min(...products), Math.max(...products));
}

function mix(a, b, weight) {
  // The exact expression is multi-affine, so all extrema occur at vertices.
  // Preserve the correlation between w and (1-w), unlike interval products.
  const vertices = [];
  for (const x of a) for (const y of b) for (const w of weight) vertices.push(x * (1 - w) + y * w);
  const scale = Math.max(...a.map(Math.abs)) + Math.max(...b.map(Math.abs));
  // Conventional round-to-nearest lerp forms and their FMA contractions have
  // fewer than eight rounding sites. This is an explicit arithmetic model,
  // not certification of arbitrary relaxed WGSL compiler transformations.
  const error = MIX_ERROR * scale + 8 * MIN_NORMAL;
  return enclose(Math.min(...vertices) - error, Math.max(...vertices) + error);
}

/** Same layer order as globalReliefField, not independent actor-only bounds.
 * Sample ranges include interpolation/projection errors supplied by their owner.
 * No skip decision, epsilon change, storage ABI or renderer installation.
 */
export function boundPointField({ radialAltitude, parent, actor, actorWeight, camera = null }) {
  const radial = input(radialAltitude, 'radialAltitude');
  const base = input(parent, 'parent'), fine = input(actor, 'actor');
  const weight = input(actorWeight, 'actorWeight', true);
  let height = mix(base, fine, weight);
  if (camera !== null) {
    if (!camera || typeof camera !== 'object') throw RangeError('camera range inputs required');
    const detail = input(camera.height, 'camera.height');
    const cameraWeight = input(camera.weight, 'camera.weight', true);
    const actorMask = input(camera.actorMask, 'camera.actorMask', true);
    height = add(height, multiply(multiply(subtract(detail, base), cameraWeight), actorMask));
  }
  return Object.freeze({ height, field: subtract(radial, height) });
}

/** Enclose f32 bilinear interpolation of any four corners in this raw range. */
export function boundBilinearHeightRange(nodes) {
  const range = input(nodes, 'nodes');
  const row = mix(range, range, [0, 1]);
  return mix(row, row, [0, 1]);
}

/** Classify an already enclosed field against the solver's acceptance band.
 * This is not a ray miss: angular support, f32 position error and field input
 * enclosures are caller obligations. An uncertain result never permits a skip.
 */
export function classifyPointFieldInterval(fieldRange, parameterRange) {
  const field = input(fieldRange, 'field'), t = input(parameterRange, 'parameter');
  if (t[0] < 0) throw RangeError('Ray parameters must be nonnegative');
  const toleranceUpperBound = adjacent(Math.max(Math.fround(0.05),
    Math.fround(t[1] * Math.fround(1e-6))), true);
  const classification = field[0] > toleranceUpperBound ? 'positive-outside-band'
    : field[1] < -toleranceUpperBound ? 'negative-outside-band' : 'uncertain';
  return Object.freeze({ classification, toleranceUpperBound });
}
