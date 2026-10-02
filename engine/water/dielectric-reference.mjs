/**
 * Independent f64 dielectric interface + Beer attenuation oracle.
 * Exact unpolarized Fresnel / Snell; not a shader port and not GPU evidence.
 */

function isDenseArray3(v) {
  if (!Array.isArray(v) || v.length !== 3) return false;
  for (let i = 0; i < 3; i++) {
    if (!(i in v) || !Number.isFinite(v[i])) return false;
  }
  return true;
}

function requireDenseVec3(v, name) {
  if (!isDenseArray3(v)) {
    throw new TypeError(`${name} must be a dense finite array3`);
  }
}

function requirePositiveFinite(x, name) {
  if (!Number.isFinite(x) || !(x > 0)) {
    throw new RangeError(`${name} must be finite and positive`);
  }
}

function requireNonNegativeFinite(x, name) {
  if (!Number.isFinite(x) || x < 0) {
    throw new RangeError(`${name} must be finite and nonnegative`);
  }
}

function normalizeStrict(v, name) {
  requireDenseVec3(v, name);
  const scale = Math.max(...v.map(Math.abs));
  if (!(scale > 0)) throw new RangeError(`${name} must have positive norm`);
  const scaled = v.map(n => n / scale);
  const len = Math.hypot(...scaled);
  if (!(len > 0) || !Number.isFinite(len)) {
    throw new RangeError(`${name} must have finite positive norm`);
  }
  return scaled.map(n => n / len);
}

/**
 * Reflect / refract at a dielectric boundary.
 * @param {number[]} direction incident ray direction (any finite nonzero length)
 * @param {number[]} outwardNormal geometric outward normal (any finite nonzero length)
 * @param {number} n1 IOR of incident medium (finite > 0)
 * @param {number} n2 IOR of transmitted medium (finite > 0)
 * @returns {{reflection:number[], transmission:number[]|null, fresnel:number, TIR:boolean}}
 */
export function dielectricInterface(direction, outwardNormal, n1, n2) {
  const I = normalizeStrict(direction, 'direction');
  let N = normalizeStrict(outwardNormal, 'outwardNormal');
  requirePositiveFinite(n1, 'n1');
  requirePositiveFinite(n2, 'n2');

  // Orient geometric normal against the incident ray (facing the incoming direction).
  let cosI = -(I[0] * N[0] + I[1] * N[1] + I[2] * N[2]);
  if (cosI < 0) {
    N = [-N[0], -N[1], -N[2]];
    cosI = -cosI;
  }
  cosI = Math.min(1, cosI);

  const reflection = [
    I[0] + 2 * cosI * N[0],
    I[1] + 2 * cosI * N[1],
    I[2] + 2 * cosI * N[2],
  ];

  // Equal IOR: no bending, no reflection energy (including grazing).
  if (n1 === n2) {
    return {
      reflection,
      transmission: [I[0], I[1], I[2]],
      fresnel: 0,
      TIR: false,
    };
  }

  const eta = n1 / n2;
  if (!Number.isFinite(eta) || !(eta > 0) || !Number.isFinite(eta * eta) || eta * eta === 0) {
    throw new RangeError('IOR ratio exceeds supported f64 arithmetic');
  }
  const tangent = I.map((n,k) => n + cosI * N[k]);
  const sin2T = eta * eta * tangent.reduce((sum,n) => sum + n*n, 0);
  if (sin2T > 1) {
    return {
      reflection,
      transmission: null,
      fresnel: 1,
      TIR: true,
    };
  }

  const cosT = Math.sqrt(1 - sin2T);
  const transmission = [
    eta * tangent[0] - cosT * N[0],
    eta * tangent[1] - cosT * N[1],
    eta * tangent[2] - cosT * N[2],
  ];

  // Exact unpolarized dielectric Fresnel (amplitude → energy).
  const rsNum = eta * cosI - cosT;
  const rsDen = eta * cosI + cosT;
  const rpNum = eta * cosT - cosI;
  const rpDen = eta * cosT + cosI;
  const Rs = (rsNum / rsDen) * (rsNum / rsDen);
  const Rp = (rpNum / rpDen) * (rpNum / rpDen);
  const fresnel = 0.5 * (Rs + Rp);

  return {
    reflection,
    transmission,
    fresnel,
    TIR: false,
  };
}

/**
 * Beer–Lambert spectral transmittance: exp(-coeff * distance) per channel.
 * @param {number[]} coeff absorption coefficients (finite, nonnegative)
 * @param {number} distance path length (finite, >= 0)
 * @returns {number[]}
 */
export function beerAttenuation(coeff, distance) {
  requireDenseVec3(coeff, 'coeff');
  for (let i = 0; i < 3; i++) {
    requireNonNegativeFinite(coeff[i], `coeff[${i}]`);
  }
  requireNonNegativeFinite(distance, 'distance');
  return [
    Math.exp(-coeff[0] * distance),
    Math.exp(-coeff[1] * distance),
    Math.exp(-coeff[2] * distance),
  ];
}
