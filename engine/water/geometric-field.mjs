const f32 = Math.fround;
const MIN_NORMAL = 2 ** -126;

/** Geometry parameters, not solver density/pressure parameters. */
export function createLiquidGeometricSpec({ influenceM = .008,
  particleVolumeM3 = .008 ** 3, maxVisits = 8192 } = {}) {
  const h = f32(influenceM);
  const radius = f32(Math.cbrt(3 / (4 * Math.PI)) * Math.cbrt(particleVolumeM3));
  if (!Number.isFinite(influenceM) || !Number.isFinite(particleVolumeM3)
    || !(particleVolumeM3 > 0) || !(h >= MIN_NORMAL && h <= 1) || !(radius >= MIN_NORMAL && radius < h)
    || !Number.isInteger(maxVisits) || maxVisits < 1 || maxVisits > 8192) {
    throw new RangeError('invalid geometric liquid influence, volume or visit budget');
  }
  return Object.freeze({ influenceM: h, radiusM: radius, particleVolumeM3, maxVisits });
}

function validatePoints(points, capacity) {
  if (!(points instanceof Float32Array) || points.length % 4 || points.length > capacity * 4
    || !points.every(Number.isFinite)) throw new TypeError('geometric liquid requires finite vec4 points');
  for (let i = 0; i < points.length; i += 4) {
    if (Math.max(Math.abs(points[i]), Math.abs(points[i + 1]), Math.abs(points[i + 2])) > 4096) {
      throw new RangeError('geometric liquid requires rebased local coordinates');
    }
  }
}

export function packLiquidGeometricParameters(queryCount, particleCount, spec) {
  if (!Number.isInteger(queryCount) || queryCount < 1 || queryCount > 4096
    || !Number.isInteger(particleCount) || particleCount < 0 || particleCount > 8192
    || queryCount * Math.max(particleCount, 1) > 16777216) {
    throw new RangeError('geometric liquid work capacity exceeded');
  }
  if (!spec || !Number.isFinite(spec.influenceM) || !Number.isFinite(spec.radiusM)
    || f32(spec.influenceM) !== spec.influenceM || f32(spec.radiusM) !== spec.radiusM
    || !(spec.influenceM >= MIN_NORMAL && spec.influenceM <= 1)
    || !(spec.radiusM >= MIN_NORMAL && spec.radiusM < spec.influenceM)
    || !Number.isInteger(spec.maxVisits) || spec.maxVisits < 1 || spec.maxVisits > 8192) {
    throw new RangeError('invalid geometric liquid specification');
  }
  const buffer = new ArrayBuffer(32), words = new Uint32Array(buffer), floats = new Float32Array(buffer);
  words.set([queryCount, particleCount, spec.maxVisits, 0]);
  floats.set([spec.influenceM, spec.radiusM, 0, 0], 4);
  if (!(floats[4] > 0 && floats[5] > 0 && floats[5] < floats[4])) {
    throw new RangeError('geometric liquid metrics collapse in f32');
  }
  return words;
}

/** Independent f64 weighted-displacement oracle. Positive inside, zero on surface.
 * The field is not a true signed-distance function and does not conserve the
 * volume of overlapping particle neighborhoods without further calibration.
 */
export function reconstructLiquidGeometricReference(queries, particles, spec) {
  validatePoints(queries, 4096); validatePoints(particles, 8192);
  packLiquidGeometricParameters(queries.length / 4, particles.length / 4, spec);
  if (particles.length / 4 > spec.maxVisits) throw new RangeError('geometric liquid visit budget exceeded');
  const field = new Float32Array(queries.length);
  const h2 = spec.influenceM ** 2;
  for (let i = 0; i < queries.length; i += 4) {
    let weight = 0;
    const center = [0, 0, 0];
    for (let j = 0; j < particles.length; j += 4) {
      const distance2 = [0, 1, 2].reduce((sum, k) => sum + (queries[i + k] - particles[j + k]) ** 2, 0);
      if (distance2 >= h2) continue;
      const w = ((h2 - distance2) / h2) ** 3;
      weight += w;
      for (let k = 0; k < 3; k++) center[k] += w * (particles[j + k] - queries[i + k]);
    }
    field[i] = weight > 0 ? spec.radiusM
      - Math.hypot(...center.map(c => c / weight)) : -spec.influenceM;
  }
  return field;
}
