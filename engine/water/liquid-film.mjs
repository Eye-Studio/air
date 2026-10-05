const MIN_NORMAL = 2 ** -126;
const MAX_COUNT = 8192;
const MAX_QUERIES = 4096;
const MAX_WORK = 16777216;
const MIN_RADIUS = Math.fround(1e-5);

/** Geometric reconstruction only; footprint is authored, not a wetting law. */
export function createLiquidFilmSpec({ footprintM, floorY = 0, maxVisits = MAX_COUNT } = {}) {
  const radius = Math.fround(footprintM), floor = Math.fround(floorY);
  if (!Number.isFinite(footprintM) || radius < MIN_RADIUS || radius > 1
    || !Number.isFinite(floorY) || Math.abs(floor) > 4096
    || !Number.isInteger(maxVisits) || maxVisits < 1 || maxVisits > MAX_COUNT)
    throw RangeError('liquid film specification');
  return Object.freeze({ footprintM: radius, floorY: floor, maxVisits });
}

/** film32: queryCount, depositCount, maxVisits, 0; radius, floor, 0, 0. */
export function packLiquidFilmParameters(queryCount, depositCount, spec) {
  if (!Number.isInteger(queryCount) || queryCount < 1 || queryCount > MAX_QUERIES
    || !Number.isInteger(depositCount) || depositCount < 0 || depositCount > MAX_COUNT
    || queryCount * Math.max(1, depositCount) > MAX_WORK)
    throw RangeError('liquid film work capacity');
  const canonical = createLiquidFilmSpec(spec);
  if (canonical.footprintM !== spec.footprintM || canonical.floorY !== spec.floorY
    || canonical.maxVisits !== spec.maxVisits
    || depositCount > spec.maxVisits) throw RangeError('liquid film canonical metrics/visits');
  const words = new Uint32Array(8), floats = new Float32Array(words.buffer);
  words.set([queryCount, depositCount, spec.maxVisits, 0]);
  floats.set([spec.footprintM, spec.floorY, 0, 0], 4);
  return words;
}

function validateLocal(x, radius) {
  if (!Number.isFinite(x) || Math.abs(x) > 4096
    || radius < 32 * 2 ** -23 * Math.abs(x))
    throw RangeError('liquid film local precision');
}

/** K=4/(pi R^2)(1-r^2/R^2)^3 inside disk; integral K dA=1. */
export function liquidFilmKernel(dx, dz, radius) {
  if (![dx, dz, radius].every(Number.isFinite) || radius < MIN_RADIUS || radius > 1)
    throw RangeError('liquid film kernel input');
  const q = (dx / radius) ** 2 + (dz / radius) ** 2;
  if (q >= 1) return Object.freeze({ heightWeight: 0, gradientX: 0, gradientZ: 0 });
  const t = 1 - q, scale = 4 / (Math.PI * radius ** 2);
  const derivative = -6 * scale * t ** 2 / radius ** 2;
  return Object.freeze({ heightWeight: scale * t ** 3,
    gradientX: derivative * dx, gradientZ: derivative * dz });
}

/** Independent f64 sampler. Deposits vec4=(local x, local z, volume m3, 0).
 * Queries vec4=(local x, local z, 0, 0); output=(height, dH/dx, dH/dz, 0).
 * Caller owns disjoint film/bulk/drop volume assignment; no automatic projection.
 */
export function sampleLiquidFilmReference(queries, deposits, spec) {
  if (!(queries instanceof Float32Array) || queries.length % 4
    || !(deposits instanceof Float32Array) || deposits.length % 4)
    throw TypeError('liquid film requires packed f32 records');
  packLiquidFilmParameters(queries.length / 4, deposits.length / 4, spec);
  for (let i = 0; i < queries.length; i += 4) {
    validateLocal(queries[i], spec.footprintM); validateLocal(queries[i + 1], spec.footprintM);
    if (queries[i + 2] !== 0 || queries[i + 3] !== 0) throw RangeError('liquid film query padding');
  }
  let volumeM3 = 0;
  for (let i = 0; i < deposits.length; i += 4) {
    validateLocal(deposits[i], spec.footprintM); validateLocal(deposits[i + 1], spec.footprintM);
    if (!Number.isFinite(deposits[i + 2]) || deposits[i + 2] < MIN_NORMAL || deposits[i + 3] !== 0)
      throw RangeError('liquid film deposit volume/padding');
    volumeM3 += deposits[i + 2];
  }
  const samples = new Float64Array(queries.length);
  for (let i = 0; i < queries.length; i += 4) {
    for (let j = 0; j < deposits.length; j += 4) {
      const k = liquidFilmKernel(queries[i] - deposits[j], queries[i + 1] - deposits[j + 1], spec.footprintM);
      const volume = deposits[j + 2];
      const terms = [volume * k.heightWeight, volume * k.gradientX, volume * k.gradientZ];
      if (!terms.every(value => Number.isFinite(Math.fround(value))
        && (value === 0 || Math.abs(value) >= MIN_NORMAL)))
        throw RangeError('liquid film f32 contribution range');
      samples[i] += volume * k.heightWeight;
      samples[i + 1] += volume * k.gradientX;
      samples[i + 2] += volume * k.gradientZ;
      if (!samples.subarray(i, i + 3).every(value => Number.isFinite(Math.fround(value))))
        throw RangeError('liquid film accumulation');
    }
    if (!samples.subarray(i, i + 4).every(value => Number.isFinite(Math.fround(value))))
      throw RangeError('liquid film accumulation');
  }
  return Object.freeze({ samples, volumeM3, scope: 'unclipped geometric film, not solver or optical acceptance' });
}

export const LiquidFilmAbi = Object.freeze({ uniformBytes: 32, maxDeposits: MAX_COUNT,
  maxQueries: MAX_QUERIES, maxWork: MAX_WORK });
