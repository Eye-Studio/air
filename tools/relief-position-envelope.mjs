import { intervalAdd, intervalMul, outwardF32 } from './composed-height-interval.mjs';

const normalMinimum = 2 ** -126;
const check = (ok, message) => { if (!ok) throw Error(`Relief position envelope: ${message}`); };
function vector(value) {
  check((Array.isArray(value) || ArrayBuffer.isView(value) && !(value instanceof DataView))
    && value.length === 3 && !(typeof SharedArrayBuffer !== 'undefined' && value.buffer instanceof SharedArrayBuffer),
  'nonshared three-vector required');
  const copy = Array.from(value);
  check(copy.every(v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e9), 'bounded F32 vector required');
  return copy;
}
function withFlush(range) {
  let [lo, hi] = range;
  // Include optional zero for any subnormal value, not just the endpoints.
  if (lo < normalMinimum && hi > 0 || lo < 0 && hi > -normalMinimum) {
    lo = Math.min(lo, 0); hi = Math.max(hi, 0);
  }
  return [lo === 0 ? -0 : lo, hi === 0 ? 0 : hi];
}
const rounded = range => withFlush(outwardF32(range));
function freeze(value) {
  for (const item of Object.values(value)) if (item && typeof item === 'object') freeze(item);
  return Object.freeze(value);
}

/** Bounded single-expression arithmetic model, NOT a terrain/WGSL certificate. */
export function boundReliefPositionF32(ray) {
  const origin = vector(ray?.origin), direction = vector(ray?.direction);
  const minimumT = ray?.minimumT, maximumT = ray?.maximumT;
  check(direction.some(v => v !== 0), 'nonzero direction required');
  check(Number.isFinite(minimumT) && Number.isFinite(maximumT) && minimumT >= 0
    && minimumT <= maximumT && maximumT <= 1e9, 'ordered finite T interval in [0,1e9] required');
  // Endpoints may be F64: include both directed F32 boundary conversions.
  const parameterRange = rounded([minimumT, maximumT]);
  const components = origin.map((value, axis) => {
    const originRange = withFlush([value, value]);
    const directionRange = withFlush([direction[axis], direction[axis]]);
    // intervalMul/Add widen each rounded F64 operation by adjacent doubles.
    // In particular, a F32 product plus an F32 addend need not be exact in F64.
    const productRealRange = intervalMul(directionRange, parameterRange);
    const productF32Range = rounded(productRealRange);
    const separateRange = rounded(intervalAdd(originRange, productF32Range));
    // No product quantization in the contracted path. Including optional flush
    // of a tiny pre-add product is conservative even when fusion retains it.
    const fusedRange = rounded(intervalAdd(originRange, withFlush(productRealRange)));
    const range = withFlush([Math.min(separateRange[0], fusedRange[0]), Math.max(separateRange[1], fusedRange[1])]);
    return { axis, originRange, directionRange, productRealRange, productF32Range, separateRange, fusedRange, range,
      operationNotes: 'Directed F32 brackets + optional subnormal flush; F64 operations enclosed by adjacent doubles.' };
  });
  return freeze({ origin, direction, interval: [minimumT, maximumT], parameterRange, components,
    positionBox: { minimum: components.map(c => c.range[0]), maximum: components.map(c => c.range[1]) },
    domainSupported: true, singleExpressionEnvelopeDerived: true, directedRoundingIncluded: true, subnormalFlushIncluded: true,
    assumptions: ['Only ro + rd*t: separate multiply/add or one contracted multiply-add; no other algebraic reassociation.',
      'ECMAScript binary64 arithmetic and Math.fround; adjacent-double enclosure before directed F32 bracketing.',
      'F32 input and operation subnormals may flush; zero sign is not constrained. Parameter hull also includes endpoint conversion.'],
    specification: 'https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy',
    canRejectRay: false, portableWgslCertificate: false, fieldCertificate: false, performanceAccepted: false,
    interpretation: 'Position arithmetic enclosure under the stated single-expression model only; not hardware attestation, arbitrary inlining, terrain support or a full-field proof.' });
}
