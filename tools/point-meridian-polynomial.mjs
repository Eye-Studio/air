import { pointMeridianInputs } from './point-meridian-qualification.mjs';
import { intervalAdd, intervalSub, intervalMul } from './composed-height-interval.mjs';

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}

/** Unmerged distributive expansion of:
 * x = sum east_i * (ro_i - anchor_i + rd_i*t)
 * h = c*R + sum (c*up_i - s*north_i) * (ro_i - anchor_i + rd_i*t).
 * Counts describe this expansion, not all compiler transformations. Directed
 * F64 intervals enclose real coefficients; no F32 rounding/FTZ budget is made.
 */
export function buildPointMeridianPolynomial(frame, origin, direction, minT, maxT) {
  const input = pointMeridianInputs(frame, origin, direction, minT, maxT);
  const tokens = { t: null };
  input.frame.forEach((v, i) => { tokens[`frame[${i}]`] = v; });
  input.origin.forEach((v, i) => { tokens[`ro[${i}]`] = v; });
  input.direction.forEach((v, i) => { tokens[`rd[${i}]`] = v; });
  const term = (sign, factors) => ({ sign, factors, degree: factors.length,
    multiplicationCount: factors.length - 1, tDegree: factors.includes('t') ? 1 : 0 });
  const termsFor = (prefix, sign, i) => [
    term(sign, [...prefix, `ro[${i}]`]),
    term(-sign, [...prefix, `frame[${i}]`]),
    term(sign, [...prefix, `rd[${i}]`, 't']),
  ];
  const x = [], h = [term(1, ['frame[21]', 'frame[3]'])];
  for (let i = 0; i < 3; i++) {
    x.push(...termsFor([`frame[${4 + i}]`], 1, i));
    h.push(...termsFor(['frame[21]', `frame[${12 + i}]`], 1, i));
    h.push(...termsFor(['frame[20]', `frame[${8 + i}]`], -1, i));
  }
  const polynomial = terms => {
    let A = [0, 0], B = [0, 0], M0 = [0, 0], M1 = [0, 0];
    for (const item of terms) {
      let coefficient = [1, 1], magnitude = [1, 1];
      for (const name of item.factors.filter(name => name !== 't')) {
        const v = tokens[name];
        coefficient = intervalMul(coefficient, [v, v]);
        magnitude = intervalMul(magnitude, [Math.abs(v), Math.abs(v)]);
      }
      if (item.sign < 0) coefficient = intervalSub([0, 0], coefficient);
      if (item.tDegree) { B = intervalAdd(B, coefficient); M1 = intervalAdd(M1, magnitude); }
      else { A = intervalAdd(A, coefficient); M0 = intervalAdd(M0, magnitude); }
    }
    // Mathematical absolute-monomial sums are nonnegative, even when outward
    // F64 padding around tiny/zero values extends below zero.
    M0[0] = Math.max(0, M0[0]); M1[0] = Math.max(0, M1[0]);
    const evaluate = (a, b, t) => intervalAdd(a, intervalMul(b, [t, t]));
    const multiplicationCount = terms.reduce((sum, item) => sum + item.multiplicationCount, 0);
    const additionCount = terms.length - 1;
    return { terms, termCount: terms.length, factorCounts: terms.map(item => item.degree),
      multiplicationCount, additionCount, operationCount: multiplicationCount + additionCount,
      coefficients: { A, B }, absoluteMonomialSum: { M0, M1 },
      endpoints: [minT, maxT].map(t => ({ t, value: evaluate(A, B, t),
        absoluteMonomialSum: evaluate(M0, M1, t) })) };
  };
  return freeze({ input, interval: [minT, maxT], tokens, x: polynomial(x), h: polynomial(h),
    scope: 'Unmerged real polynomial bookkeeping with outward F64 coefficients only',
    compilerOperationBoundProven: false, f32ErrorBudgetAsserted: false, ftzBudgetAsserted: false,
    portableWgslCertificate: false, canRejectRay: false, performanceAccepted: false });
}
