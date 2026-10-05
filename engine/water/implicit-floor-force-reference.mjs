import { packSurfaceEnergyParameters } from './surface-energy-reference.mjs';

const LOCAL = 4096;
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const RANGE_GUARD = 2;
const CLOSED_RADIUS_ULPS = 8;

function validatePositions(positions, count, label) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array)
    || positions.length % 4 || !positions.every(Number.isFinite)
    || positions.some((v, i) => i % 4 !== 3 && Math.abs(v) > LOCAL))
    throw new TypeError(`${label} local vec4 positions`);
  if (!Number.isInteger(count) || count < 0 || count > positions.length / 4)
    throw new RangeError(`${label} active count`);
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

function requireScalar(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new TypeError(label);
  return value;
}

function requireAnchor(anchorXZ) {
  if (anchorXZ == null) return [0, 0];
  if (!Array.isArray(anchorXZ) && !(ArrayBuffer.isView(anchorXZ)))
    throw new TypeError('floor boundary anchorXZ');
  if (anchorXZ.length !== 2
    || ![anchorXZ[0], anchorXZ[1]].every(v => typeof v === 'number' && Number.isFinite(v)))
    throw new TypeError('floor boundary anchorXZ');
  return [anchorXZ[0], anchorXZ[1]];
}

function requireIndex(value) {
  if (!Number.isSafeInteger(value) || value < INT32_MIN || value > INT32_MAX)
    throw new RangeError('implicit floor sample index');
  return value;
}

function latticeRange(center, origin, radius, spacing, sign) {
  const relative = sign > 0 ? center - origin : origin - center;
  const lo = (relative - radius) / spacing - 0.5;
  const hi = (relative + radius) / spacing - 0.5;
  if (![lo, hi].every(Number.isFinite)) throw new RangeError('implicit floor sample index');
  const start = requireIndex(Math.floor(Math.min(lo, hi)) - RANGE_GUARD);
  const end = requireIndex(Math.ceil(Math.max(lo, hi)) + RANGE_GUARD);
  return [start, end];
}

/**
 * CPU force oracle for the finite 6s floor halo without a global floor list.
 * Same weighted pair formula as surfaceEnergyBoundaryReference; no energy claim.
 * Floor voxels exist iff a closed 6s ball around any active F contains them.
 * Neighbor/density queries use a local 3s stencil keyed by lattice indices.
 */
export function implicitFloorForceReference(fluidF, bodyB, options = {}) {
  const { countF = fluidF?.length / 4, countB = bodyB?.length / 4,
    spacing, gammaFV, gammaFB, gammaBV, gammaBF, epsilon = 0.05 } = options;
  validatePositions(fluidF, countF, 'implicit floor fluid');
  validatePositions(bodyB, countB, 'implicit floor body');
  if (countF > 512 || countF + countB > 65536)
    throw new RangeError('implicit floor real count capacity');
  const gamma = [gammaFV, gammaFB, gammaBV, gammaBF].map(value => {
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new TypeError('surface energy gamma scalars');
    const g = Math.fround(value);
    if (value < 0 || !Number.isFinite(g)) throw new RangeError('surface energy gamma range');
    return g;
  });
  const words = packSurfaceEnergyParameters(0,
    { spacing, mass: 1, sigma: gamma[0], epsilon, maxVisits: 512 });
  const packed = new Float32Array(words.buffer);
  const s = packed[4], e = packed[7];
  const floorY = requireScalar(options.floorY, 'implicit floor floorY');
  if (Math.abs(floorY) > LOCAL) throw new RangeError('implicit floor floorY local range');
  const [anchorX, anchorZ] = requireAnchor(options.anchorXZ);
  if (Math.abs(anchorX) > LOCAL || Math.abs(anchorZ) > LOCAL)
    throw new RangeError('implicit floor anchor local range');
  const support = 3 * s, halo = 6 * s, volume = s ** 3, area = Math.PI * s ** 2 / 4;
  const coefficient = (8 / Math.PI) / support ** 3;
  if (!(support > 0) || !Number.isFinite(support) || !(halo > 0) || !Number.isFinite(halo)
    || !Number.isFinite(volume) || !(volume > 0))
    throw new RangeError('implicit floor spacing');
  const n = countF + countB;
  const positions = new Float64Array(n * 4);
  positions.set(fluidF.subarray(0, countF * 4));
  positions.set(bodyB.subarray(0, countB * 4), countF * 4);
  let frameMagnitude = Math.max(Math.abs(floorY), Math.abs(anchorX), Math.abs(anchorZ));
  for (let i = 0; i < n * 4; i++) {
    if (i % 4 !== 3) frameMagnitude = Math.max(frameMagnitude, Math.abs(positions[i]));
  }
  if (s < 32 * Number.EPSILON * frameMagnitude)
    throw new RangeError('implicit floor spacing/origin precision');
  const ratios = new Float64Array(n);
  ratios.set(volumeRatios(options.volumesF, countF, volume));
  ratios.set(volumeRatios(options.volumesB, countB, volume), countF);
  const sample = (ix, iy, iz) => {
    const x = anchorX + (ix + 0.5) * s;
    const y = floorY - (iy + 0.5) * s;
    const z = anchorZ + (iz + 0.5) * s;
    if (![x, y, z].every(Number.isFinite))
      throw new RangeError('implicit floor sample coordinate');
    if (Math.abs(x) > LOCAL || Math.abs(y) > LOCAL || Math.abs(z) > LOCAL)
      throw new RangeError('implicit floor sample coordinate');
    return [x, y, z];
  };
  const membership = new Map();
  const density = new Map();
  let membershipQueries = 0, densityQueries = 0, stencilVisits = 0;
  const keyOf = (ix, iy, iz) => `${ix},${iy},${iz}`;
  const admitted = (ix, iy, iz, cache = false) => {
    const key = keyOf(ix, iy, iz);
    if (membership.has(key)) return membership.get(key);
    membershipQueries++;
    let hit = false;
    if (iy >= 0) {
      const [x, y, z] = sample(ix, iy, iz);
      for (let i = 0; i < countF; i++) {
        if (Math.hypot(x - positions[i * 4], y - positions[i * 4 + 1], z - positions[i * 4 + 2])
          <= halo * (1 + CLOSED_RADIUS_ULPS * Number.EPSILON)) {
          hit = true;
          break;
        }
      }
    }
    if (cache) membership.set(key, hit);
    return hit;
  };
  const forEachStencil = (px, py, pz, visit) => {
    const [ix0, ix1] = latticeRange(px, anchorX, support, s, 1);
    const [iz0, iz1] = latticeRange(pz, anchorZ, support, s, 1);
    let [iy0, iy1] = latticeRange(py, floorY, support, s, -1);
    iy0 = Math.max(0, iy0);
    if (iy0 > iy1) return;
    requireIndex(iy0);
    requireIndex(iy1);
    const nx = ix1 - ix0 + 1, ny = iy1 - iy0 + 1, nz = iz1 - iz0 + 1;
    if (![nx, ny, nz].every(v => Number.isSafeInteger(v) && v > 0))
      throw new RangeError('implicit floor stencil range');
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          requireIndex(ix); requireIndex(iy); requireIndex(iz);
          stencilVisits++;
          const [x, y, z] = sample(ix, iy, iz);
          if (Math.hypot(x - px, y - py, z - pz) >= support) continue;
          visit(ix, iy, iz, x, y, z);
        }
      }
    }
  };
  const kernel = (dx, dy, dz, ratio) => {
    const r = Math.hypot(dx, dy, dz), q = r / support;
    if (q >= 1) return 0;
    const shape = q < 0.5 ? 1 - 6 * q * q + 6 * q ** 3 : 2 * (1 - q) ** 3;
    return volume * coefficient * shape * ratio;
  };
  const floorDensity = (ix, iy, iz, x, y, z) => {
    const key = keyOf(ix, iy, iz);
    if (density.has(key)) return density.get(key);
    densityQueries++;
    let sumF = 0, sumB = 0;
    for (let j = 0; j < n; j++) {
      const value = kernel(x - positions[j * 4], y - positions[j * 4 + 1], z - positions[j * 4 + 2], ratios[j]);
      if (j < countF) sumF += value; else sumB += value;
    }
    forEachStencil(x, y, z, (jx, jy, jz, wx, wy, wz) => {
      if (!admitted(jx, jy, jz, false)) return;
      sumB += kernel(x - wx, y - wy, z - wz, 1);
    });
    const BV = 1 - sumF - sumB, BF = sumF;
    const cV = Math.max(BV, 0), cF = Math.max(BF, 0);
    const record = Object.freeze({
      BV, BF,
      wBV: cV / Math.hypot(cV, e),
      wBF: cF / Math.hypot(cF, e),
    });
    density.set(key, record);
    return record;
  };
  const sumF = new Float64Array(n), sumB = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const px = positions[i * 4], py = positions[i * 4 + 1], pz = positions[i * 4 + 2];
    for (let j = 0; j < n; j++) {
      const value = kernel(px - positions[j * 4], py - positions[j * 4 + 1], pz - positions[j * 4 + 2], ratios[j]);
      if (j < countF) sumF[i] += value; else sumB[i] += value;
    }
    forEachStencil(px, py, pz, (ix, iy, iz, x, y, z) => {
      if (!admitted(ix, iy, iz, true)) return;
      sumB[i] += kernel(px - x, py - y, pz - z, 1);
    });
  }
  const weightFV = new Float64Array(countF), weightFB = new Float64Array(countF);
  const weightBV = new Float64Array(countB), weightBF = new Float64Array(countB);
  for (let i = 0; i < countF; i++) {
    const cV = Math.max(1 - sumF[i] - sumB[i], 0), cB = Math.max(sumB[i], 0);
    weightFV[i] = cV / Math.hypot(cV, e);
    weightFB[i] = cB / Math.hypot(cB, e);
  }
  for (let i = 0; i < countB; i++) {
    const k = countF + i;
    const cV = Math.max(1 - sumF[k] - sumB[k], 0), cF = Math.max(sumF[k], 0);
    weightBV[i] = cV / Math.hypot(cV, e);
    weightBF[i] = cF / Math.hypot(cF, e);
  }
  const forceF = new Float64Array(countF * 4);
  const forceB = new Float64Array(countB * 4);
  const accumulate = (i, j, pairWeight, dx, dy, dz, ratioJ) => {
    const r = Math.hypot(dx, dy, dz), q = r / support;
    if (r === 0 || q >= 1) return;
    const derivative = q < 0.5 ? -12 * q + 18 * q * q : -6 * (1 - q) ** 2;
    const prefactor = area * volume * pairWeight * coefficient;
    const scale = (support * r === 0 && q < .5
      ? prefactor * (-12 + 18 * q) / (support * support)
      : prefactor * derivative / (support * r))
      * ratios[i] * ratioJ;
    const add = (target, base, sign) => {
      target[base] += sign * scale * dx;
      target[base + 1] += sign * scale * dy;
      target[base + 2] += sign * scale * dz;
    };
    if (i < countF) add(forceF, i * 4, 1);
    else add(forceB, (i - countF) * 4, 1);
    if (j < 0) return;
    if (j < countF) add(forceF, j * 4, -1);
    else add(forceB, (j - countF) * 4, -1);
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = positions[i * 4] - positions[j * 4];
      const dy = positions[i * 4 + 1] - positions[j * 4 + 1];
      const dz = positions[i * 4 + 2] - positions[j * 4 + 2];
      let pairWeight;
      if (j < countF) pairWeight = gamma[0] * (weightFV[i] + weightFV[j]);
      else if (i >= countF) pairWeight = gamma[2] * (weightBV[i - countF] + weightBV[j - countF]);
      else pairWeight = gamma[0] * weightFV[i] + gamma[2] * weightBV[j - countF]
        - gamma[1] * weightFB[i] - gamma[3] * weightBF[j - countF];
      accumulate(i, j, pairWeight, dx, dy, dz, ratios[j]);
    }
  }
  for (let i = 0; i < n; i++) {
    const px = positions[i * 4], py = positions[i * 4 + 1], pz = positions[i * 4 + 2];
    forEachStencil(px, py, pz, (ix, iy, iz, x, y, z) => {
      if (!admitted(ix, iy, iz, true)) return;
      const floor = floorDensity(ix, iy, iz, x, y, z);
      const dx = px - x, dy = py - y, dz = pz - z;
      const pairWeight = i < countF
        ? gamma[0] * weightFV[i] + gamma[2] * floor.wBV - gamma[1] * weightFB[i] - gamma[3] * floor.wBF
        : gamma[2] * (weightBV[i - countF] + floor.wBV);
      accumulate(i, -1, pairWeight, dx, dy, dz, 1);
    });
  }
  if (![...forceF, ...forceB].every(Number.isFinite))
    throw new RangeError('implicit floor finite result');
  return Object.freeze({
    forceF, forceB, membershipQueries, densityQueries, stencilVisits,
  });
}
