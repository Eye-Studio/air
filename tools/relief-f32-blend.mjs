// QA operation-tree bounds only; no arbitrary reassociation/field/rejection certificate.
import { f32Sub, f32Div, f32WidenUlp } from './relief-f32-ops.mjs';
import { intervalAdd as add, intervalSub as sub, intervalMul as mul, outwardF32 } from './composed-height-interval.mjs';

const normal = 2 ** -126, tiny = 2 ** -149;
const fixed = x => [x, x];
const absMax = a => Math.max(Math.abs(a[0]), Math.abs(a[1]));
const input = a => f32WidenUlp(a, 0);
const rounded = a => input(outwardF32(a));
const hull = ranges => [Math.min(...ranges.map(a => a[0])), Math.max(...ranges.map(a => a[1]))];
const positiveAdd = (...values) => values.reduce((sum, value) => add(sum, fixed(value)), [0, 0])[1];
const positiveMul = (a, b) => mul(fixed(a), fixed(b))[1];
function operation(real) {
  const range = rounded(real), magnitude = absMax(range);
  const view = new DataView(new ArrayBuffer(4)); view.setFloat32(0, magnitude);
  const exponent = view.getUint32(0) >>> 23 & 255;
  const spacing = exponent ? 2 ** (exponent - 150) : tiny;
  const canFlush = range[0] < normal && range[1] > 0 || range[0] < 0 && range[1] > -normal;
  // One above-binade ULP covers either directed rounding; optional output FTZ
  // adds at most the smallest positive normal value, not an observed epsilon.
  return { range, error: positiveAdd(spacing, canFlush ? normal : 0) };
}
function expanded(real, error) {
  if (!Number.isFinite(error) || error < 0) throw Error('Relief F32 blend: unsupported error overflow');
  return rounded(add(real, [-error, error]));
}

/** Inherited a*(1-t)+b*t, including partial contraction, with |t|<=2. */
export function f32Mix(a, b, t) {
  a = input(a); b = input(b); t = input(t);
  if (absMax(t) > 2) throw Error('Relief F32 blend: unsupported mix weight outside [-2,2]');
  // The real expression is multiaffine, so only the two T endpoints are needed.
  const real = hull(t.map(w => add(mul(a, sub([1, 1], fixed(w))), mul(b, fixed(w)))));
  const complement = operation(sub([1, 1], t));
  const productA = operation(mul(a, complement.range));
  const productB = operation(mul(b, t));
  const finalAdd = operation(add(productA.range, productB.range));
  const error = positiveAdd(positiveMul(absMax(a), complement.error), productA.error, productB.error, finalAdd.error);
  return expanded(real, error);
}

/** Inherited clamp followed by t*t*(3-2*t); output is NOT clipped to [0,1]. */
export function f32Smoothstep(edge0, edge1, x) {
  edge0 = input(edge0); edge1 = input(edge1); x = input(x);
  if (!(edge0[1] < edge1[0])) throw Error('Relief F32 blend: unsupported uncertain/nonincreasing edges');
  const ratio = f32Div(f32Sub(x, edge0), f32Sub(edge1, edge0));
  const t = input([Math.max(0, Math.min(1, ratio[0])), Math.max(0, Math.min(1, ratio[1]))]);
  // The exact polynomial is monotone on [0,1]; keep T correlated here.
  const polynomial = w => mul(mul(fixed(w), fixed(w)), sub([3, 3], mul([2, 2], fixed(w))));
  const real = hull(t.map(polynomial));
  const squareReal = mul(t, t), linearReal = sub([3, 3], mul([2, 2], t));
  const square = operation(squareReal), twice = operation(mul([2, 2], t));
  const complement = operation(sub([3, 3], twice.range));
  const finalMul = operation(mul(square.range, complement.range));
  const linearError = positiveAdd(twice.error, complement.error);
  const error = positiveAdd(positiveMul(absMax(squareReal), linearError),
    positiveMul(absMax(linearReal), square.error), positiveMul(square.error, linearError), finalMul.error);
  return expanded(real, error);
}
