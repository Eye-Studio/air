import { packSurfaceEnergyParameters } from './surface-energy-reference.mjs';

function validatePositions(positions, count) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array)
    || positions.length % 4 || !positions.every(Number.isFinite)
    || positions.some((v, i) => i % 4 !== 3 && Math.abs(v) > 4096))
    throw new TypeError('surface energy local vec4 positions');
  if (!Number.isInteger(count) || count < 0 || count > positions.length / 4)
    throw new RangeError('surface energy active count');
}

function volumeRatios(values, count, restVolume) {
  if (values === undefined) return new Float64Array(count).fill(1);
  if (!(values instanceof Float32Array || values instanceof Float64Array) || values.length !== count)
    throw new TypeError('surface energy scalar volume array');
  const ratios = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const v = values[i];
    if (!Number.isFinite(v) || v < 2 ** -126 || !Number.isFinite(v / restVolume))
      throw new RangeError('surface energy positive normal volume');
    ratios[i] = v / restVolume;
  }
  return ratios;
}

/**
 * Bounded CPU staging oracle, not a wetting/pressure/contact solver.
 * Probst/Teschner (2024), eq.8-12 and section 5.2: equal V=s^3,
 * A=pi*s^2/4, cubic kernel support=3s, including self density.
 * Inputs are already local meters (no world-origin conversion here); xyz stays
 * double precision, w is finite unused padding. Scalars are packed to f32 like
 * the homogeneous oracle. gamma* is nonnegative J/m^2, epsilon dimensionless.
 * countF/countB default to full buffers; maxVisits bounds combined all-pairs.
 * forceF/forceB are vec4 newtons; netForce is the total momentum rate, not a
 * time-integrated momentum. Torque is about the supplied local origin (N m).
 * Optional volumesF/volumesB are separate scalar m^3 quadrature weights.
 * Area scales linearly with represented volume, A_i=A*V_i/V, so splitting
 * coincident quadrature samples preserves energy and total force. This is a
 * discretization extension, not independently calibrated physical surface area.
 * No GPU ABI, solver integration, macroscopic angle or puddle claim.
 */
export function surfaceEnergyBoundaryReference(fluidF, boundaryB, options = {}) {
  const { countF = fluidF?.length / 4, countB = boundaryB?.length / 4,
    spacing, gammaFV, gammaFB, gammaBV, gammaBF, epsilon = 0.05,
    maxVisits = 512 } = options;
  validatePositions(fluidF, countF);
  validatePositions(boundaryB, countB);
  const words = packSurfaceEnergyParameters(countF + countB,
    { spacing, mass: 1, sigma: gammaFV, epsilon, maxVisits });
  if (countF + countB > maxVisits) throw new RangeError('surface energy neighbor budget');
  const packed = new Float32Array(words.buffer);
  const s = packed[4], e = packed[7];
  const gamma = [gammaFV, gammaFB, gammaBV, gammaBF].map(value => {
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new TypeError('surface energy gamma scalars');
    const g = Math.fround(value);
    if (value < 0 || !Number.isFinite(g)) throw new RangeError('surface energy gamma range');
    return g;
  });
  // Reject negative raw values that packing could otherwise round to -0.
  if (gammaFV < 0) throw new RangeError('surface energy gamma range');
  const support = 3 * s, volume = s ** 3, area = Math.PI * s ** 2 / 4;
  const coefficient = (8 / Math.PI) / support ** 3;
  const n = countF + countB;
  const ratios = new Float64Array(n);
  ratios.set(volumeRatios(options.volumesF, countF, volume));
  ratios.set(volumeRatios(options.volumesB, countB, volume), countF);
  const positions = new Float64Array(n * 4);
  positions.set(fluidF.subarray(0, countF * 4));
  positions.set(boundaryB.subarray(0, countB * 4), countF * 4);
  const contribution = { FV: new Float64Array(countF), FB: new Float64Array(countF),
    BV: new Float64Array(countB), BF: new Float64Array(countB) };
  const weight = Object.fromEntries(Object.entries(contribution).map(([key, v]) => [key, new Float64Array(v.length)]));
  const force = new Float64Array(n * 4);
  const difference = (i, j) => [0, 1, 2].map(k => positions[i * 4 + k] - positions[j * 4 + k]);
  for (let i = 0; i < n; i++) {
    let sumF = 0, sumB = 0;
    for (let j = 0; j < n; j++) {
      const q = Math.hypot(...difference(i, j)) / support;
      if (q >= 1) continue;
      const shape = q < 0.5 ? 1 - 6 * q * q + 6 * q ** 3 : 2 * (1 - q) ** 3;
      const value = volume * coefficient * shape * ratios[j];
      if (j < countF) sumF += value; else sumB += value;
    }
    if (i < countF) {
      contribution.FV[i] = 1 - sumF - sumB;
      contribution.FB[i] = sumB;
    } else {
      contribution.BV[i - countF] = 1 - sumF - sumB;
      contribution.BF[i - countF] = sumF;
    }
  }
  let energy = 0;
  for (const [phase, key] of ['FV', 'FB', 'BV', 'BF'].entries()) {
    for (let i = 0; i < contribution[key].length; i++) {
      const c = Math.max(contribution[key][i], 0), length = Math.hypot(c, e);
      weight[key][i] = c / length;
      // Rationalized eq.9, avoiding subtractive cancellation near C=0.
      const index = phase < 2 ? i : countF + i;
      energy += gamma[phase] * area * c * c / (length + e) * ratios[index];
    }
  }
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = difference(i, j), r = Math.hypot(...d), q = r / support;
    if (r === 0 || q >= 1) continue;
    let pairWeight;
    if (j < countF) pairWeight = gamma[0] * (weight.FV[i] + weight.FV[j]);
    else if (i >= countF) pairWeight = gamma[2] * (weight.BV[i - countF] + weight.BV[j - countF]);
    else pairWeight = gamma[0] * weight.FV[i] + gamma[2] * weight.BV[j - countF]
      - gamma[1] * weight.FB[i] - gamma[3] * weight.BF[j - countF];
    const derivative = q < 0.5 ? -12 * q + 18 * q * q : -6 * (1 - q) ** 2;
    // Cancel q/r only when the distance denominator underflows; do not turn
    // distinct finite coordinates into a singular 0/0 at the kernel center.
    const prefactor = area * volume * pairWeight * coefficient;
    const scale = (support * r === 0 && q < .5
      ? prefactor * (-12 + 18 * q) / (support * support)
      : prefactor * derivative / (support * r))
      * ratios[i] * ratios[j];
    for (let k = 0; k < 3; k++) {
      const value = scale * d[k];
      force[i * 4 + k] += value;
      force[j * 4 + k] -= value;
    }
  }
  const netForce = [0, 0, 0], torque = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [x, y, z] = positions.subarray(i * 4, i * 4 + 3);
    const [fx, fy, fz] = force.subarray(i * 4, i * 4 + 3);
    for (let k = 0; k < 3; k++) netForce[k] += force[i * 4 + k];
    torque[0] += y * fz - z * fy;
    torque[1] += z * fx - x * fz;
    torque[2] += x * fy - y * fx;
  }
  if (![energy, ...force, ...netForce, ...torque,
    ...Object.values(contribution).flatMap(v => [...v]),
    ...Object.values(weight).flatMap(v => [...v])].every(Number.isFinite))
    throw new RangeError('surface energy finite result');
  return { contribution, weight, forceF: force.slice(0, countF * 4),
    forceB: force.slice(countF * 4), energy, netForce, torque };
}
