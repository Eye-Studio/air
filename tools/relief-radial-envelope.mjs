// QA operation-tree envelope. Retains ray dependence; never grants rejection.
import { intervalAdd as add, intervalSub as sub, intervalMul as mul, nextDown, nextUp, outwardF32 } from './composed-height-interval.mjs';
import { f32Input, f32Add, f32Sub, f32Mul, f32Div, f32Dot3, f32Sqrt } from './relief-f32-ops.mjs';
import { f32Normalize3 } from './relief-geographic-ops.mjs';
import { boundReliefPositionF32 } from './relief-position-envelope.mjs';
import { roundoffF32, dotRoundoffF32 } from './relief-rounding-budget.mjs';

const fixed = x => [x, x], abs = a => Math.max(Math.abs(a[0]), Math.abs(a[1]));
const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const sum = values => values.reduce((a, b) => add(a, b), [0, 0]);
const magnitudeSum = values => sum(values.map(fixed))[1];
const symmetric = x => [-x, x];
const flushError = a => a[0] < 2 ** -126 && a[1] > 0 || a[0] < 0 && a[1] > -(2 ** -126) ? 2 ** -126 : 0;
const errorSub = (a, b) => magnitudeSum([roundoffF32(sub(a, b)), flushError(a), flushError(b)]);
const errorMul = (a, b) => magnitudeSum([roundoffF32(mul(a, b)),
  mul(fixed(abs(a)), fixed(flushError(b)))[1], mul(fixed(abs(b)), fixed(flushError(a)))[1],
  mul(fixed(flushError(a)), fixed(flushError(b)))[1]]);
const errorAdd = (a, b) => magnitudeSum([roundoffF32(add(a, b)), flushError(a), flushError(b)]);
const realDot = (a, b) => sum(a.map((x, i) => mul(x, b[i])));
function square(a) {
  const p = mul(a, a);
  return [a[0] <= 0 && a[1] >= 0 ? 0 : Math.max(0, p[0]), p[1]];
}
function divideReal(a, b) {
  if (!(b[0] > 0)) throw Error('Relief radial: unsupported positive denominator');
  const quotients = a.flatMap(x => b.map(y => x / y));
  if (!quotients.every(Number.isFinite)) throw Error('Relief radial: unsupported real division overflow');
  return [nextDown(Math.min(...quotients)), nextUp(Math.max(...quotients))];
}
function extrema(a, b, c) {
  const evaluate = t => add(mul(add(mul(fixed(a), t), fixed(b)), t), fixed(c));
  const values = [evaluate([0, 0]), evaluate([1, 1])];
  if (a > 0 && b < 0 && b > -2 * a) {
    const denominator = mul([2, 2], fixed(a));
    const vertex = divideReal(fixed(-b), denominator);
    const lo = Math.max(0, vertex[0]), hi = Math.min(1, vertex[1]);
    if (lo <= hi) values.push(evaluate([lo, hi]));
  }
  return [Math.min(...values.map(x => x[0])), Math.max(...values.map(x => x[1]))];
}
const realRoot = a => f32Sqrt(outwardF32(a)); // Contains real sqrt too, not an exact host sqrt oracle.

export function boundReliefRadialF32(frame, ray) {
  const position = boundReliefPositionF32(ray);
  const vector = a => Array.isArray(a) && a.length === 3 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e9);
  if (!frame || !vector(frame.cameraPosition) || !vector(frame.bodyCenter)
      || ![frame.radius, frame.cameraHeight].every(v => Number.isFinite(v) && Math.fround(v) === v)
      || frame.radius <= 12000 || frame.radius > 1e9 || Math.abs(frame.cameraHeight) > 1e9) throw TypeError('Bounded F32 radial frame required');
  const result = (data, reason = null) => freeze({ ...data, reason, operationTreeSupported: reason === null,
    rayParameterCorrelationRetained: reason === null, arbitraryReassociationSupported: false,
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false });
  try {
    const R = frame.radius, H = f32Input(frame.cameraHeight), camera = frame.cameraPosition.map(f32Input);
    const up = f32Normalize3(camera.map((x, i) => f32Sub(x, f32Input(frame.bodyCenter[i]))));
    const d = position.positionBox.minimum.map((v, i) => f32Sub([v, position.positionBox.maximum[i]], camera[i]));
    const vertical = f32Dot3(d, up), ev = dotRoundoffF32(d, up);
    const h = f32Add(H, vertical), eh = errorAdd(H, vertical);
    const tangent = d.map((a, i) => f32Sub(a, f32Mul(up[i], vertical)));
    const et = d.map((a, i) => magnitudeSum([errorMul(up[i], vertical), errorSub(a, f32Mul(up[i], vertical))]));

    // Position/subtraction error is a free bounded offset, NOT the width of the
    // entire ray box. For each u it admits that point's independent error choice.
    const positionErrors = position.components.map((c, i) => {
      const productError = roundoffF32(c.productRealRange);
      const addError = errorAdd(c.originRange, c.productF32Range);
      return magnitudeSum([productError, addError, errorSub(c.range, camera[i])]);
    });
    const t = position.parameterRange;
    const start = position.components.map((c, i) => add(sub(add(c.originRange, mul(c.directionRange, fixed(t[0]))), camera[i]), symmetric(positionErrors[i])));
    const travel = position.components.map(c => mul(c.directionRange, sub(fixed(t[1]), fixed(t[0]))));
    const v0 = add(realDot(start, up), symmetric(ev)), v1 = realDot(travel, up);
    const h0 = add(add(H, v0), symmetric(eh));
    const tangent0 = start.map((a, i) => add(sub(a, mul(up[i], v0)), symmetric(et[i])));
    const tangent1 = travel.map((a, i) => sub(a, mul(up[i], v1)));
    const A = add(square(v1), sum(tangent1.map(square)));
    const B = mul([2, 2], add(mul(add(fixed(R), h0), v1), realDot(tangent0, tangent1)));
    const C = add(mul(h0, add(fixed(2 * R), h0)), sum(tangent0.map(square)));
    const lower = extrema(Math.max(0, A[0]), B[0], C[0]), upper = extrema(A[1], B[1], C[1]);
    const coreN = [lower[0], upper[1]], coreSquare = add(fixed(R * R), coreN);
    if (!(coreSquare[0] > 2 ** -100 && coreSquare[1] <= 1e30)) throw Error('Relief radial: unsupported central/sqrt domain');
    const transform = n => divideReal(fixed(n), add(realRoot(add(fixed(R * R), fixed(n))), fixed(R)));
    const core = [transform(coreN[0])[0], transform(coreN[1])[1]];

    const twiceRPlusH = f32Add(fixed(2 * R), h);
    const tt = f32Dot3(tangent, tangent), ett = dotRoundoffF32(tangent, tangent);
    const numeratorError = add(mul(h, symmetric(errorAdd(fixed(2 * R), h))),
      symmetric(magnitudeSum([errorMul(h, twiceRPlusH), ett, errorAdd(f32Mul(h, twiceRPlusH), tt)])));
    const rPlusH = f32Add(fixed(R), h), ea = errorAdd(fixed(R), h);
    const squareError = sum([mul(mul([2, 2], add(fixed(R), h)), symmetric(ea)), [0, mul(fixed(ea), fixed(ea))[1]],
      symmetric(magnitudeSum([errorMul(rPlusH, rPlusH), ett, errorAdd(f32Mul(rPlusH, rPlusH), tt)]))]);
    const perturbedSquare = add(coreSquare, squareError);
    if (!(perturbedSquare[0] > 2 ** -100 && perturbedSquare[1] <= 1e30)) throw Error('Relief radial: unsupported perturbed sqrt domain');
    const root = realRoot(coreSquare), perturbedRoot = realRoot(perturbedSquare);
    const rootShift = divideReal(squareError, add(root, perturbedRoot));
    // ULP(y)<=2*2^-23*abs(y) covers binade boundaries. Inherited sqrt uses
    // inverseSqrt(2ULP), then division(2.5ULP): relative <=9e/(1-4e).
    const epsilon = 2 ** -23;
    const relativeSqrt = divideReal(fixed(9 * epsilon), sub([1, 1], fixed(4 * epsilon)))[1];
    const builtinRootError = mul(fixed(abs(perturbedRoot)), fixed(relativeSqrt))[1];
    const sqrtActual = f32Sqrt(outwardF32(perturbedSquare));
    const denominatorError = add(rootShift, symmetric(magnitudeSum([builtinRootError, errorAdd(sqrtActual, fixed(R))])));
    const denominator = add(add(root, fixed(R)), denominatorError);
    const correction = divideReal(sub(numeratorError, mul(core, denominatorError)), denominator);
    const beforeDivisionRound = add(core, correction);
    const finalError = magnitudeSum([mul(fixed(5 * epsilon), fixed(abs(beforeDivisionRound)))[1], 2 * 2 ** -126]);
    const radial = outwardF32(add(beforeDivisionRound, symmetric(finalError)));
    return result({ radial, coreRadial: core, correction, finalDivisionError: finalError,
      coreNumerator: coreN, numeratorError, denominatorError, positionErrors, verticalError: ev,
      cameraHeightError: eh, tangentErrors: et, up, positionBox: position.positionBox });
  } catch (error) {
    if (!/^(Relief (radial|F32|geographic|rounding)|No finite outward F32 interval|F64 interval overflow|Expected finite F64)/.test(error.message)) throw error;
    return result({ radial: null }, error.message);
  }
}
