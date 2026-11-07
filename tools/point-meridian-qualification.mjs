// CPU/F64 evaluation of an exact-real affine model, not an exact-arithmetic
// implementation or an enclosure of rounded pointHeightCoordinate execution.
function values(input, length) {
  if (!(Array.isArray(input) || input instanceof Float32Array)
      || input.length !== length
      || (typeof SharedArrayBuffer !== 'undefined' && input.buffer instanceof SharedArrayBuffer)) {
    throw TypeError('Dense nonshared F32 array required');
  }
  const copy = [];
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(input, i) || !Number.isFinite(input[i]) || Math.fround(input[i]) !== input[i]) {
      throw TypeError('Dense finite F32 values required');
    }
    copy.push(input[i]);
  }
  return copy;
}

export function pointMeridianInputs(frame, origin, direction, minT, maxT) {
  const f = values(frame, 32), ro = values(origin, 3), rd = values(direction, 3);
  if (!rd.some(v => v !== 0) || !Number.isFinite(minT) || !Number.isFinite(maxT)
      || minT < 0 || minT > maxT || maxT > 1e12) throw RangeError('Bounded nonzero ray required');
  if (![f[7], f[11]].every(v => Number.isInteger(v) && v >= 3 && v <= 1025)
      || !(f[18] > 0)) throw RangeError('Valid point widths and positive longitude scale required');
  return Object.freeze({ frame: Object.freeze(f), origin: Object.freeze(ro), direction: Object.freeze(rd) });
}

export function qualifyPointMeridian(frame, origin, direction, minT, maxT) {
  const { frame: f, origin: ro, direction: rd } = pointMeridianInputs(frame, origin, direction, minT, maxT);
  const dot = (v, offset) => v.reduce((sum, x, i) => sum + x * f[offset + i], 0);
  const q = ro.map((v, i) => v - f[i]);
  const x = Object.freeze([dot(q, 4), dot(rd, 4)]);
  const h = Object.freeze([
    f[21] * (f[3] + dot(q, 12)) - f[20] * dot(q, 8),
    f[21] * dot(rd, 12) - f[20] * dot(rd, 8),
  ]);
  const determinant = h[0] * x[1] - x[0] * h[1];
  const endpoints = Object.freeze([minT, maxT].map(t => {
    const xt = x[0] + x[1] * t, ht = h[0] + h[1] * t;
    return Object.freeze({ t, x: xt, h: ht,
      longitudeCoordinate: ht > 0 ? f[16] + Math.atan2(xt, ht) * f[18] : null });
  }));
  if (![...x, ...h, determinant, ...endpoints.flatMap(e => [e.x, e.h, e.longitudeCoordinate ?? 0])]
      .every(Number.isFinite)) throw RangeError('Nonfinite F64 model');
  const positiveH = endpoints.every(e => e.h > 0);
  const coords = endpoints.map(e => e.longitudeCoordinate);
  const classification = !positiveH ? 'unresolved-horizon'
    : coords.every(v => v < 0) ? 'west-no-entry'
    : coords.every(v => v > f[7] - 1) ? 'east-no-entry' : 'unresolved-support';
  return Object.freeze({ x, h, determinant, endpoints, positiveH, classification,
    monotonicity: determinant < 0 ? 'decreasing' : determinant > 0 ? 'increasing' : 'constant',
    modelNoEntry: classification === 'west-no-entry' || classification === 'east-no-entry',
    scope: 'F64 evaluation of exact-real affine longitude model only; not rounded shader execution',
    canRejectRay: false, portableWgslCertificate: false, performanceAccepted: false });
}
