// Bounded absolute arithmetic-error budgets, not field/rejection certificates.
import { intervalAdd, intervalMul, outwardF32, nextUp } from './composed-height-interval.mjs';
import { f32Mul, f32WidenUlp } from './relief-f32-ops.mjs';

const normal = 2 ** -126, tiny = 2 ** -149;
const absMax = a => Math.max(Math.abs(a[0]), Math.abs(a[1]));
const fixed = x => [x, x];
const sum = values => values.reduce((a, x) => intervalAdd(a, fixed(x)), [0, 0])[1];
const product = (a, b) => intervalMul(fixed(a), fixed(b))[1];
const flushPossible = a => a[0] < normal && a[1] > 0 || a[0] < 0 && a[1] > -normal;
const check = (ok, text) => { if (!ok) throw Error(`Relief rounding budget: unsupported ${text}`); };

/** Absolute directed rounding/output-FTZ error for any exact real value in range. */
export function roundoffF32(realRange) {
  check(Array.isArray(realRange) && realRange.length === 2 && Number.isFinite(realRange[0])
    && Number.isFinite(realRange[1]) && realRange[0] <= realRange[1], 'finite ordered real interval');
  const rounded = outwardF32(realRange);
  check(absMax(rounded) <= 1e30, 'output range/overflow');
  const view = new DataView(new ArrayBuffer(4)); view.setFloat32(0, absMax(rounded));
  const exponent = view.getUint32(0) >>> 23 & 255;
  const ulp = exponent ? 2 ** (exponent - 150) : tiny;
  const error = sum([ulp, flushPossible(realRange) ? normal : 0]);
  check(Number.isFinite(error) && error >= 0, 'error overflow');
  return nextUp(error);
}

/** Error versus the ORIGINAL F32 operands, including optional input flushing. */
export function dotRoundoffF32(a, b) {
  check(Array.isArray(a) && Array.isArray(b) && a.length === 3 && b.length === 3, 'three-interval dot vectors');
  const left = Array.from(a, x => f32WidenUlp(x, 0)), right = Array.from(b, x => f32WidenUlp(x, 0));
  const errors = [], magnitudes = [];
  for (let i = 0; i < 3; i++) {
    const real = intervalMul(left[i], right[i]), rounded = f32Mul(left[i], right[i]);
    const fa = flushPossible(a[i]) ? normal : 0, fb = flushPossible(b[i]) ? normal : 0;
    // (a+da)*(b+db)-a*b: input FTZ can change a normal product to zero.
    errors.push(sum([roundoffF32(real), product(absMax(a[i]), fb), product(absMax(b[i]), fa), product(fa, fb)]));
    magnitudes.push(Math.max(absMax(real), absMax(rounded)));
  }
  // S encloses all partial exact/rounded product sums in every ordering.
  // Product FTZ also covers those values flushing as later addition inputs.
  const s = sum(magnitudes), first = roundoffF32([-s, s]);
  const secondMagnitude = sum([s, first]), second = roundoffF32([-secondMagnitude, secondMagnitude]);
  const error = sum([...errors, first, second]);
  check(Number.isFinite(error) && error >= 0, 'dot error overflow');
  return error;
}
