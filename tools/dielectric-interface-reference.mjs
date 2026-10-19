/** Independent f64 optics oracle; no production shader imports or f32 arithmetic replay.
 * normal faces the incident medium: dot(direction, normal) <= 0.
 * Inputs must be finite unit vectors within 2e-5 in length; admitted rounding
 * error is normalized before evaluation (including quantized fixture inputs).
 * IORs are finite positive numbers. Results are lossless energy-flux fractions,
 * not radiance throughput: no eta-squared factor is included.
 */
const UNIT_TOLERANCE = 2e-5;
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalized = (v) => {
  const length = Math.hypot(...v);
  return v.map(x => x / length);
};

function unitVector(value, name) {
  if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== 3
      || !Array.from(value).every(x => typeof x === 'number' && Number.isFinite(x))) {
    throw new TypeError(`${name} must be a finite three-component vector`);
  }
  const v = Array.from(value);
  if (Math.abs(Math.hypot(...v) - 1) > UNIT_TOLERANCE) {
    throw new RangeError(`${name} must be unit length within ${UNIT_TOLERANCE}`);
  }
  return normalized(v);
}

export function referenceDielectricInterface({ direction, normal, etaIncident, etaTransmitted }) {
  const d = unitVector(direction, 'direction');
  const n = unitVector(normal, 'normal');
  for (const eta of [etaIncident, etaTransmitted]) {
    if (typeof eta !== 'number' || !Number.isFinite(eta) || eta <= 0) {
      throw new RangeError('IORs must be finite and positive');
    }
  }
  const dn = dot(d, n);
  if (dn > 0) throw new RangeError('normal must face the incident medium');
  const cosI = Math.min(1, -dn);
  const reflected = normalized(d.map((x, i) => x - 2 * dn * n[i]));
  const result = (transmitted, fresnel, tir) => ({ reflected, transmitted,
    fresnel, transmittance: 1 - fresnel, tir });
  if (etaIncident === etaTransmitted) return result([...d], 0, false);

  // Tangent magnitude preserves tiny angles even when cosI rounds to one.
  const tangent = cross(n, cross(d, n));
  const sinI = Math.hypot(...tangent);
  const sinT = sinI === 0 ? 0 : (etaIncident / etaTransmitted) * sinI;
  if (sinT > 1) return result(null, 1, true);
  const cosT = Math.sqrt((1 - sinT) * (1 + sinT));
  const transmitted = sinI === 0 ? n.map(x => -x)
    : normalized(tangent.map((x, i) => x / sinI * sinT - n[i] * cosT));
  if (cosI === 0) return result(transmitted, 1, false);

  // Scale indices together to avoid overflowing the amplitude denominators.
  const scale = Math.max(etaIncident, etaTransmitted);
  const ni = etaIncident / scale, nt = etaTransmitted / scale;
  const rs = (ni * cosI - nt * cosT) / (ni * cosI + nt * cosT);
  const rp = (nt * cosI - ni * cosT) / (nt * cosI + ni * cosT);
  return result(transmitted, Math.min(1, (rs * rs + rp * rp) / 2), false);
}

/** Fresh deterministic f32 inputs, evaluated in f64 AFTER quantization.
 * expectedStatus is the GPU policy (1 transmit, 2 TIR, 3 unresolved), not the
 * mathematical classification in expected.tir. All IORs fit GPU [0.125, 8].
 */
export function dielectricInterfaceCases() {
  const cases = [];
  function add(name, direction, etaIncident, etaTransmitted, options = {}) {
    const input = { direction: direction.map(Math.fround),
      normal: (options.normal ?? [0, 1, 0]).map(Math.fround),
      etaIncident: Math.fround(etaIncident), etaTransmitted: Math.fround(etaTransmitted) };
    const expected = referenceDielectricInterface(input);
    cases.push({ name, input, expected, expectedStatus: options.expectedStatus
      ?? (expected.tir ? 2 : 1), ...('critical' in options ? { critical: options.critical } : {}) });
  }
  const at = angle => [Math.sin(angle), -Math.cos(angle), 0];
  add('normal-air-glass', [0, -1, 0], 1, 1.5);
  add('normal-glass-air', [0, -1, 0], 1.5, 1);
  add('oblique-air-glass', at(0.7), 1, 1.5);
  add('oblique-glass-air', at(0.4), 1.5, 1);
  add('brewster-air-glass', at(Math.atan(1.5)), 1, 1.5);
  add('critical-below', at(Math.asin(0.5) - 0.001), 2, 1);
  add('critical-exact', [0.5, -Math.sqrt(0.75), 0], 2, 1,
    { expectedStatus: 3, critical: true });
  add('critical-above', at(Math.asin(0.5) + 0.001), 2, 1);
  add('tir-glass-air', at(1), 1.5, 1);
  add('extreme-grazing', [1, -1e-12, 0], 1, 1.5);
  add('exact-grazing', [1, 0, 0], 1, 1.5);
  add('matched-normal', [0, -1, 0], 1.5, 1.5);
  add('matched-oblique', at(0.7), 1.5, 1.5);
  add('matched-grazing', [1, 0, 0], 1.5, 1.5);
  add('tiny-angle-high-ratio', [1e-9, -1, 0], 8, 0.125);
  add('high-ratio-transmit', at(0.005), 8, 0.125);
  add('high-ratio-tir', at(0.1), 8, 0.125);
  add('low-ratio-oblique', at(1), 0.125, 8);
  add('rotated-normal', [0, 0, -1], 1, 1.5, { normal: [0, 0, 1] });
  return cases;
}


