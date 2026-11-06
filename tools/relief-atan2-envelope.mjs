import { intervalAdd as add, intervalSub as sub, intervalMul as mul, nextDown, nextUp, outwardF32 } from './composed-height-interval.mjs';
import { f32WidenUlp } from './relief-f32-ops.mjs';

const check = (ok, message) => { if (!ok) throw Error(`Relief atan2 envelope: ${message}`); };
const pair = a => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && a[0] <= a[1];
function divide(a, b) {
  check(b[0] > 0, 'positive real denominator required');
  return mul(a, [nextDown(1 / b[1]), nextUp(1 / b[0])]);
}
// On |u|<=1/2 the omitted alternating term is <=(1/2)^65/65.
// Every host operation is enclosed, so Math.atan/atan2 accuracy is not assumed.
function series(u) {
  check(pair(u) && Math.max(Math.abs(u[0]), Math.abs(u[1])) <= 0.5, 'reduced argument required');
  const square = mul(u, u);
  let power = [...u], sum = [0, 0];
  for (let k = 0; k < 32; k++) {
    const term = divide(power, [2 * k + 1, 2 * k + 1]);
    sum = k % 2 ? sub(sum, term) : add(sum, term); power = mul(power, square);
  }
  const remainder = nextUp(2 ** -65 / 65);
  return add(sum, [-remainder, remainder]);
}
const halfAngle = series([0.5, 0.5]);
// atan(1/2)+atan(1/3)=pi/4, since the tangent addition quotient is one.
const halfPi = mul([2, 2], add(halfAngle, series([nextDown(1 / 3), nextUp(1 / 3)])));
function unitAtan(value) {
  check(value >= 0 && value <= 1, 'unit argument required');
  if (value <= 0.5) return series([value, value]);
  const reduced = divide(sub([value, value], [0.5, 0.5]), add([1, 1], mul([0.5, 0.5], [value, value])));
  return add(halfAngle, series(reduced));
}
function positiveAtan(value) {
  check(Number.isFinite(value) && value >= 0, 'finite positive argument required');
  if (value <= 1) return unitAtan(value);
  const inverse = divide([1, 1], [value, value]);
  // Mathematical reciprocal is in [0,1], even if enclosure rounding crosses it.
  const lo = Math.max(0, inverse[0]), hi = Math.min(1, inverse[1]);
  return sub(halfPi, [unitAtan(lo)[0], unitAtan(hi)[1]]);
}
function scalarAtan2(y, x) {
  const ratio = divide([Math.abs(y), Math.abs(y)], [x, x]);
  check(ratio.every(Number.isFinite), 'finite real ratio required');
  const positive = [positiveAtan(Math.max(0, ratio[0]))[0], positiveAtan(ratio[1])[1]];
  return y < 0 ? [-positive[1], -positive[0]] : positive;
}

/** Real angle enclosure for x>0; this does not use host transcendental functions. */
export function reliefRealAtan2PositiveX(y, x) {
  check(pair(y) && pair(x) && x[0] > 0, 'finite intervals and positive x required');
  const corners = y.flatMap(a => x.map(b => scalarAtan2(a, b)));
  return [Math.min(...corners.map(a => a[0])), Math.max(...corners.map(a => a[1]))];
}

/** Dated WGSL atan2 accuracy domain only; uncertain axes fail closed. */
export function reliefF32Atan2PositiveX(y, x) {
  check(pair(y) && pair(x) && x[0] >= 2 ** -126 && x[1] <= 2 ** 126,
    'atan2 x accuracy domain unsupported');
  check(y[0] > 0 && y[0] >= 2 ** -126 || y[1] < 0 && y[1] <= -(2 ** -126),
    'atan2 y normal/one-sign accuracy domain unsupported');
  return f32WidenUlp(outwardF32(reliefRealAtan2PositiveX(y, x)), 4096);
}
