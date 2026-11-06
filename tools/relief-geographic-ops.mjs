// QA bounded operation trees only; no arbitrary reassociation or field/rejection certificate.
// https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy
import { f32WidenUlp, f32Dot3, f32Sqrt, f32Div, f32Mul, f32Sub } from './relief-f32-ops.mjs';
import { reliefF32Atan2PositiveX } from './relief-atan2-envelope.mjs';
import { intervalAdd, outwardF32, nextUp } from './composed-height-interval.mjs';

const input = a => f32WidenUlp(a, 0);

/** normalize(x) inherited from component-wise x/sqrt(dot(x,x)). */
export function f32Normalize3(vector) {
  if (!Array.isArray(vector) || vector.length !== 3) throw Error('Relief geographic ops: unsupported three-interval vector');
  const owned = Array.from(vector, input);
  const length = f32Sqrt(f32Dot3(owned, owned));
  return Object.freeze(owned.map(component => f32Div(component, length)));
}

/** Interior one-sign asin: union-overbound of inherited and absolute-error paths. */
export function f32AsinInterior(y) {
  y = input(y);
  const normal = 2 ** -126;
  if (!(y[0] >= normal && y[1] < 1 || y[1] <= -normal && y[0] > -1)) {
    throw Error('Relief geographic ops: unsupported asin axis/subnormal/pole interval');
  }
  const radicand = f32Sub([1, 1], f32Mul(y, y));
  const x = f32Sqrt(radicand);
  const inherited = reliefF32Atan2PositiveX(y, x);
  // Each rounded intermediate hull contains its exact real values too. Thus
  // inherited contains real asin, and widening it contains the worse-of union.
  // nextUp also encloses the exact decimal specification allowance 6.81e-5.
  const allowance = nextUp(6.81e-5);
  return input(outwardF32(intervalAdd(inherited, [-allowance, allowance])));
}
