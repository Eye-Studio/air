// Conditional theorem for the unmerged expanded product/sum family only.
// This does NOT establish a bound for arbitrary compiler factoring/reassociation.
import { buildPointMeridianPolynomial } from './point-meridian-polynomial.mjs';
import { intervalAdd as add, intervalMul as mul, nextDown, nextUp, outwardF32 } from './composed-height-interval.mjs';
import { reliefRealAtan2PositiveX } from './relief-atan2-envelope.mjs';
import { f32Add, f32Mul, f32Input, f32WidenUlp } from './relief-f32-ops.mjs';

const fixed = n => [n, n];
const sum = list => list.reduce((a, b) => add(a, fixed(b)), [0, 0]);
const normal = 2 ** -126, epsilon = 2 ** -23;
function freeze(x) { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; }
function divide(a, b) {
  if (!(b[0] > 0)) throw Error('Expanded meridian: nonpositive denominator');
  return mul(a, [nextDown(1 / b[1]), nextUp(1 / b[0])]);
}

export function boundExpandedPointMeridian(frame, origin, direction, minT, maxT) {
  const p = buildPointMeridianPolynomial(frame, origin, direction, minT, maxT);
  const {frame: f, origin: ro, direction: rd} = p.input;
  const axes = [4,5,6,8,9,10,12,13,14,20,21].map(i => f[i]);
  if (axes.some(v => Math.abs(v) > 1) || rd.some(v => Math.abs(v) > 1)
      || [...ro, ...f.slice(0,4)].some(v => Math.abs(v) > 1e9)) {
    throw RangeError('Expanded meridian: bounded small factors and one large factor per monomial required');
  }
  // Every product subtree has <=1 large factor. Subsequent multiplication
  // amplifies an absolute FTZ error by at most L0+t; sum nodes do not amplify it.
  const L0 = sum([1, ...ro.map(Math.abs), ...f.slice(0,4).map(Math.abs)])[1];
  const budgets = {};
  for (const name of ['x','h']) {
    const q = p[name], N = q.operationCount;
    const denominator = [nextDown(1-N*epsilon), nextUp(1-N*epsilon)];
    const gamma = divide(fixed(N*epsilon), denominator)[1];
    // At most two input flushes and one output flush per expanded operation.
    // Subsequent relative errors are covered by 1/(1-N*epsilon).
    const ftz = divide(fixed(3*N*normal), denominator)[1];
    const E0 = add(mul(fixed(gamma), fixed(q.absoluteMonomialSum.M0[1])), mul(fixed(ftz), fixed(L0)))[1];
    const E1 = add(mul(fixed(gamma), fixed(q.absoluteMonomialSum.M1[1])), fixed(ftz))[1];
    budgets[name] = { N, gamma, ftz, E0, E1,
      lower: [nextDown(q.coefficients.A[0]-E0), nextDown(q.coefficients.B[0]-E1)],
      upper: [nextUp(q.coefficients.A[1]+E0), nextUp(q.coefficients.B[1]+E1)] };
  }
  const at = (affine, t) => add(fixed(affine[0]), mul(fixed(affine[1]), fixed(t)));
  const endpoints = [minT,maxT].map(t => ({t,
    x: [at(budgets.x.lower,t)[0], at(budgets.x.upper,t)[1]],
    h: [at(budgets.h.lower,t)[0], at(budgets.h.upper,t)[1]] }));
  const flags = { compilerOperationBoundProven: false, arbitraryReassociationSupported: false,
    portableWgslCertificate: false, canRejectRay: false, performanceAccepted: false };
  const result = (coordinate, reason, extra={}) => freeze({ interval:[minT,maxT], budgets, endpoints, L0,
    coordinate, reason, ...extra,
    conditionalExpandedNoEntry: coordinate !== null && (coordinate[1]<0 || coordinate[0]>f[7]-1),
    family: 'Unmerged monomial products followed by a signed sum; any product/sum parenthesization or order, no factoring',
    ...flags });
  if (endpoints.some(e => e.h[0]<normal || e.h[1]>2**126)
      || !(endpoints.every(e=>e.x[0]>=normal) || endpoints.every(e=>e.x[1]<=-normal))) {
    return result(null,'Uncertain horizon or atan2 normal-input domain');
  }
  // Each corner is a ratio of affine functions with a positive denominator;
  // its derivative has constant sign. Enclose corner extrema at BOTH endpoints.
  const corners = endpoints.flatMap(e=>e.x.flatMap(x=>e.h.map(h=>divide(fixed(x),fixed(h)))));
  const ratio = [Math.min(...corners.map(x=>x[0])),Math.max(...corners.map(x=>x[1]))];
  const realAngle = reliefRealAtan2PositiveX(ratio,[1,1]);
  const angle = f32WidenUlp(outwardF32(realAngle),4096);
  const coordinate = f32Add(f32Input(f[16]), f32Mul(angle,f32Input(f[18])));
  return result(coordinate,null,{ratio,realAngle,angle});
}
