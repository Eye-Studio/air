const MAX_DEGREE = 16;
function own(object, key) {
  const d = Object.getOwnPropertyDescriptor(object, key);
  if (!d || !Object.hasOwn(d, 'value')) throw TypeError(`Own data field required: ${key}`);
  return d.value;
}
function finite(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw RangeError('Finite number required; arithmetic overflow');
  return value;
}
function degree(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_DEGREE) throw RangeError('Degree must be in 0..16');
  return value;
}

/** Tensor Bernstein coefficients, y-major, on [0,1]^2. No runtime registration. */
export function createBernsteinPatch(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw TypeError('Patch object required');
  const degreeX = degree(own(options, 'degreeX')), degreeY = degree(own(options, 'degreeY'));
  const source = own(options, 'coefficients'), count = (degreeX + 1) * (degreeY + 1);
  if (!Array.isArray(source) || own(source, 'length') !== count) throw TypeError('Dense coefficient array shape');
  const coefficients = [];
  for (let i = 0; i < count; i++) coefficients.push(finite(own(source, String(i))));
  return Object.freeze({ degreeX, degreeY, coefficients: Object.freeze(coefficients) });
}

function elevate(p, targetX, targetY) {
  let { degreeX: nx, degreeY: ny, coefficients: c } = p;
  while (nx < targetX || ny < targetY) {
    const xAxis = nx < targetX, dx = nx + Number(xAxis), dy = ny + Number(!xAxis);
    const next = new Array((dx + 1) * (dy + 1));
    for (let y = 0; y <= dy; y++) for (let x = 0; x <= dx; x++) {
      const i = xAxis ? x : y, n = xAxis ? dx : dy;
      const at = (xx, yy) => c[yy * (nx + 1) + xx];
      const left = i === 0 ? 0 : (i / n) * at(x - Number(xAxis), y - Number(!xAxis));
      const right = i === n ? 0 : ((n - i) / n) * at(x, y);
      next[y * (dx + 1) + x] = finite(left + right);
    }
    c = next; nx = dx; ny = dy;
  }
  return c;
}

export function addBernsteinPatches(a, b) {
  a = createBernsteinPatch(a); b = createBernsteinPatch(b);
  const degreeX = Math.max(a.degreeX, b.degreeX), degreeY = Math.max(a.degreeY, b.degreeY);
  const ac = elevate(a, degreeX, degreeY), bc = elevate(b, degreeX, degreeY);
  return createBernsteinPatch({ degreeX, degreeY, coefficients: ac.map((v, i) => finite(v + bc[i])) });
}

function choose(n, k) {
  let result = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) result = result * (n - i + 1) / i;
  return result;
}

export function multiplyBernsteinPatches(a, b) {
  a = createBernsteinPatch(a); b = createBernsteinPatch(b);
  const degreeX = degree(a.degreeX + b.degreeX), degreeY = degree(a.degreeY + b.degreeY);
  const coefficients = new Array((degreeX + 1) * (degreeY + 1)).fill(0);
  for (let ay = 0; ay <= a.degreeY; ay++) for (let ax = 0; ax <= a.degreeX; ax++) {
    for (let by = 0; by <= b.degreeY; by++) for (let bx = 0; bx <= b.degreeX; bx++) {
      const wx = choose(a.degreeX, ax) * choose(b.degreeX, bx) / choose(degreeX, ax + bx);
      const wy = choose(a.degreeY, ay) * choose(b.degreeY, by) / choose(degreeY, ay + by);
      const product = finite(a.coefficients[ay * (a.degreeX + 1) + ax] * b.coefficients[by * (b.degreeX + 1) + bx]);
      const index = (ay + by) * (degreeX + 1) + ax + bx;
      coefficients[index] = finite(coefficients[index] + finite(product * wx * wy));
    }
  }
  return createBernsteinPatch({ degreeX, degreeY, coefficients });
}

export function scaleBernsteinPatch(p, s) {
  p = createBernsteinPatch(p); finite(s);
  return createBernsteinPatch({ degreeX: p.degreeX, degreeY: p.degreeY,
    coefficients: p.coefficients.map(v => finite(v * s)) });
}

function casteljau(values, t) {
  if (t === 0) return values[0];
  if (t === 1) return values[values.length - 1];
  for (let n = values.length - 1; n > 0; n--) {
    for (let i = 0; i < n; i++) values[i] = finite((1 - t) * values[i] + t * values[i + 1]);
  }
  return values[0];
}

export function evaluateBernsteinPatch(p, u, v) {
  p = createBernsteinPatch(p); finite(u); finite(v);
  if (u < 0 || u > 1 || v < 0 || v > 1) throw RangeError('Parameters must be in [0,1]');
  const rows = [], width = p.degreeX + 1;
  for (let y = 0; y <= p.degreeY; y++) rows.push(casteljau(p.coefficients.slice(y * width, (y + 1) * width), u));
  return casteljau(rows, v);
}

function split(values, t) {
  const n = values.length - 1;
  if (t === 0) return [new Array(n + 1).fill(values[0]), values.slice()];
  if (t === 1) return [values.slice(), new Array(n + 1).fill(values[n])];
  const work = values.slice(), left = [work[0]], right = new Array(n + 1);
  right[n] = work[n];
  for (let level = 1; level <= n; level++) {
    for (let i = 0; i <= n - level; i++) work[i] = finite((1 - t) * work[i] + t * work[i + 1]);
    left.push(work[0]); right[n - level] = work[n - level];
  }
  return [left, right];
}
function restrictLine(values, lo, hi) {
  return split(split(values, hi)[0], lo / hi)[1];
}

/** Reparameterize a strict subrectangle to [0,1]^2 by de Casteljau subdivision.
 * Polynomial identity is exact in exact arithmetic; f64 rounding is not certified.
 */
export function restrictBernsteinPatch(p, rectangle) {
  p = createBernsteinPatch(p);
  if (!rectangle || typeof rectangle !== 'object' || Array.isArray(rectangle)) throw TypeError('Rectangle object required');
  const u0 = finite(own(rectangle, 'u0')), u1 = finite(own(rectangle, 'u1'));
  const v0 = finite(own(rectangle, 'v0')), v1 = finite(own(rectangle, 'v1'));
  if (!(0 <= u0 && u0 < u1 && u1 <= 1 && 0 <= v0 && v0 < v1 && v1 <= 1)) {
    throw RangeError('Ordered nonempty rectangle within [0,1]^2 required');
  }
  const width = p.degreeX + 1, rows = [], coefficients = new Array(p.coefficients.length);
  for (let y = 0; y <= p.degreeY; y++) {
    rows.push(restrictLine(p.coefficients.slice(y * width, (y + 1) * width), u0, u1));
  }
  for (let x = 0; x < width; x++) {
    const column = restrictLine(rows.map(row => row[x]), v0, v1);
    for (let y = 0; y <= p.degreeY; y++) coefficients[y * width + x] = column[y];
  }
  return createBernsteinPatch({ degreeX: p.degreeX, degreeY: p.degreeY, coefficients });
}

/** Exact-arithmetic convex hull of stored coefficients, NOT a universal certificate.
 * The separate f64 allowance is heuristic only: no interval, libm, GPU, input
 * conversion or accumulated operation-history proof. Units assume metre-valued
 * coefficients. minimum/maximum are the raw hull, not allowance-expanded limits.
 */
export function boundBernsteinPatch(p) {
  p = createBernsteinPatch(p);
  const minimum = Math.min(...p.coefficients), maximum = Math.max(...p.coefficients);
  const scale = Math.max(Math.abs(minimum), Math.abs(maximum));
  const arithmeticAllowanceMeters = finite(Math.max(64 * Number.MIN_VALUE,
    scale * (64 * Number.EPSILON * (p.degreeX + 1) * (p.degreeY + 1))));
  return Object.freeze({ minimum, maximum, arithmeticAllowanceMeters, arithmeticCertified: false });
}
