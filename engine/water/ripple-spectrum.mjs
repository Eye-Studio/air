// Isolated local-meter linear spectrum; no renderer globals or shader bindings.
export const RIPPLE_PHYSICS = Object.freeze({ g: 9.81, rho: 1000, sigma: 0.072 });
export const RIPPLE_LIMITS = Object.freeze({ localMeters: 4096, timeSeconds: 4096, maxHeightM: 0.001 });
export const RIPPLE_BANDS = Object.freeze([
  [0.018, 1, -0.65, 0.7], [0.032, 2, 0.4, 2.1],
  [0.055, 3, -0.25, 4.2], [0.09, 4, 0.15, 1.3],
  [0.16, 5, -0.45, 5.1], [0.28, 5, 0.55, 3.4],
].map(([wavelengthM, weight, angle, phase]) => Object.freeze({ wavelengthM, weight, angle, phase })));

function finite(name, value, min, max = Infinity) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be finite in [${min}, ${max}]`);
  }
  return value;
}

export function deepWaterOmega(k, { g = 9.81, rho = 1000, sigma = 0.072 } = {}) {
  for (const [name, value] of Object.entries({ k, g, rho, sigma })) finite(name, value, Number.MIN_VALUE);
  const omega = Math.sqrt(g * k + (sigma / rho) * ((k * k) * k));
  finite('omega', omega, Number.MIN_VALUE);
  return omega;
}

// C1 taper: fully resolved at k*f <= 1, fully suppressed at k*f >= 3.
export function rippleAttenuation(k, footprintM) {
  finite('k', k, Number.MIN_VALUE);
  finite('footprintM', footprintM, 0, RIPPLE_LIMITS.localMeters);
  const u = Math.max(0, Math.min(1, (k * footprintM - 1) * 0.5));
  return (1 - u) * ((1 - u) * (1 + 2 * u));
}

function coefficient(name, value, positive = false) {
  const rounded = Math.fround(value);
  finite(name, rounded, positive ? Number.MIN_VALUE : -Infinity);
  return rounded;
}

export function createRippleSpectrum({
  strength = 1, windSpeedMps = 4, windAngleRad = 0, maxHeightM = 0.0005,
  g = 9.81, rho = 1000, sigma = 0.072,
} = {}) {
  finite('strength', strength, 0, 1);
  finite('windSpeedMps', windSpeedMps, 0);
  finite('windAngleRad', windAngleRad, -Math.PI * 2, Math.PI * 2);
  finite('maxHeightM', maxHeightM, 0, RIPPLE_LIMITS.maxHeightM);
  deepWaterOmega(1, { g, rho, sigma });
  const settings = Object.freeze({ strength, windSpeedMps, windAngleRad, maxHeightM, g, rho, sigma });
  const budget = maxHeightM * (strength * Math.min(windSpeedMps / 4, 1));
  const weightSum = RIPPLE_BANDS.reduce((sum, b) => sum + b.weight, 0);
  const coefficients = Object.freeze(RIPPLE_BANDS.map(b => {
    const k = coefficient('k', 2 * Math.PI / b.wavelengthM, true);
    const angle = windAngleRad + b.angle;
    // Round amplitudes conservatively down so the authored height cap is never exceeded.
    const raw = budget * (b.weight / weightSum);
    let amplitude = Math.fround(raw);
    if (amplitude > raw) amplitude = Math.fround(amplitude * (1 - 2 ** -23));
    const omega = coefficient('omega', deepWaterOmega(k, { g, rho, sigma }), true);
    // Leave headroom for the full phase expression, not merely the stored omega.
    finite('phase argument range', (Math.abs(k * Math.cos(angle)) + Math.abs(k * Math.sin(angle))
      + omega) * RIPPLE_LIMITS.timeSeconds + Math.abs(b.phase), 0, 2 ** 24);
    return Object.freeze({
      k, qx: coefficient('qx', k * Math.cos(angle)), qz: coefficient('qz', k * Math.sin(angle)),
      amplitude, omega,
      phase: coefficient('phase', b.phase),
    });
  }));
  const bounds = Object.freeze(coefficients.reduce((sum, b) => {
    const q = Math.hypot(b.qx, b.qz);
    return { heightM: sum.heightM + b.amplitude,
      slope: sum.slope + b.amplitude * q,
      curvaturePerM: sum.curvaturePerM + (b.amplitude * q) * q };
  }, { heightM: 0, slope: 0, curvaturePerM: 0 }));

  function phasesAt({ x, z, timeSeconds }) {
    finite('phase anchor x', x, -RIPPLE_LIMITS.localMeters, RIPPLE_LIMITS.localMeters);
    finite('phase anchor z', z, -RIPPLE_LIMITS.localMeters, RIPPLE_LIMITS.localMeters);
    finite('phase anchor time', timeSeconds, -RIPPLE_LIMITS.timeSeconds, RIPPLE_LIMITS.timeSeconds);
    return Object.freeze(coefficients.map(b => {
      const phase = ((b.qx * x + b.qz * z) - b.omega * timeSeconds) + b.phase;
      const turn = 2 * Math.PI;
      return Math.fround(phase - Math.round(phase / turn) * turn);
    }));
  }

  function sample({ x, z, timeSeconds, footprintM = 0 }) {
    finite('x', x, -RIPPLE_LIMITS.localMeters, RIPPLE_LIMITS.localMeters);
    finite('z', z, -RIPPLE_LIMITS.localMeters, RIPPLE_LIMITS.localMeters);
    finite('timeSeconds', timeSeconds, -RIPPLE_LIMITS.timeSeconds, RIPPLE_LIMITS.timeSeconds);
    finite('footprintM', footprintM, 0, RIPPLE_LIMITS.localMeters);
    let height = 0, dx = 0, dz = 0, xx = 0, xz = 0, zz = 0;
    if (budget === 0) return { height, gradient: [dx, dz], hessian: [xx, xz, zz] };
    for (const b of coefficients) {
      const a = b.amplitude * rippleAttenuation(b.k, footprintM);
      const phase = ((b.qx * x + b.qz * z) - b.omega * timeSeconds) + b.phase;
      const h = a * Math.sin(phase);
      const d = a * Math.cos(phase);
      height += h;
      dx += d * b.qx;
      dz += d * b.qz;
      xx += (-h * b.qx) * b.qx;
      xz += (-h * b.qx) * b.qz;
      zz += (-h * b.qz) * b.qz;
    }
    return { height, gradient: [dx, dz], hessian: [xx, xz, zz] };
  }

  function wgslSource(prefix = 'airRipple') {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(prefix)) throw new RangeError('prefix must be an alphanumeric WGSL identifier starting with a letter');
    const literal = n => `${n.toExponential(16)}f`;
    const body = budget === 0 ? '' : coefficients.map((b, i) => `  {
    let qx = ${literal(b.qx)};
    let qz = ${literal(b.qz)};
    let a = ${literal(b.amplitude)} * ${prefix}Attenuation(${literal(b.k)}, footprintM);
    let phase = ((qx * localXZ.x + qz * localXZ.y) - ${literal(b.omega)} * timeSeconds) + phases[${i}];
    let h = a * sin(phase);
    let d = a * cos(phase);
    result.x += h;
    result.y += d * qx;
    result.z += d * qz;
  }`).join('\n');
    return `// Host validates finite local inputs; +/-4096 is the CPU domain, not a GPU precision guarantee.
// GPU callers must rebase coordinates/time with phasesAt; direct wide-phase sampling loses precision.
// Returns (height meters, dh/dx, dh/dz); footprint held fixed for derivatives.
fn ${prefix}Attenuation(k: f32, footprintM: f32) -> f32 {
  let u = clamp((k * footprintM - 1.0) * 0.5, 0.0, 1.0);
  return (1.0 - u) * ((1.0 - u) * (1.0 + 2.0 * u));
}
// Supply phasesAt(anchor) and matching x/z/time deltas; no recompilation on rebasing.
fn ${prefix}SampleWithPhases(localXZ: vec2<f32>, timeSeconds: f32, footprintM: f32,
    phases: array<f32, ${coefficients.length}>) -> vec3<f32> {
  var result = vec3<f32>(0.0);
${body}
  return result;
}
fn ${prefix}Sample(localXZ: vec2<f32>, timeSeconds: f32, footprintM: f32) -> vec3<f32> {
  return ${prefix}SampleWithPhases(localXZ, timeSeconds, footprintM,
    array<f32, ${coefficients.length}>(${coefficients.map(b => literal(b.phase)).join(', ')}));
}
`;
  }
  return Object.freeze({ settings, coefficients, bounds, sample, phasesAt, wgslSource });
}
