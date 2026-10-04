const PI = Math.PI;
const f32 = Math.fround;
const MIN_VOLUME = 1e-18;
const MAX_VOLUME = .5;

/** Exact continuum volume above a plane for a center on/above that plane. */
export function massCapVolume(radius, height) {
  if (!Number.isFinite(radius) || !(radius > 0 && radius <= 1)
    || !Number.isFinite(height) || !(height >= 0 && height <= 8192)) {
    throw new RangeError('mass cap requires bounded radius and nonnegative height');
  }
  if (height >= radius) return 4 * PI / 3 * radius ** 3;
  const capHeight = radius + height;
  return PI / 3 * capHeight ** 2 * (2 * radius - height);
}

/** Mass-preserving isolated-drop geometry, not a general merged liquid surface. */
export function createMassCapDrop({ volumeM3, center, floorY = 0 } = {}) {
  const volume = f32(volumeM3);
  if (!Number.isFinite(volumeM3) || !(volume >= MIN_VOLUME && volume <= MAX_VOLUME)
    || !Array.isArray(center) || center.length !== 3
    || Array.from(center).some(v => !Number.isFinite(v) || f32(v) !== v || Math.abs(v) > 4096)
    || !Number.isFinite(floorY) || f32(floorY) !== floorY || Math.abs(floorY) > 4096
    || center[1] < floorY) throw new RangeError('invalid canonical mass cap input');
  const height = center[1] - floorY;
  const freeRadius = Math.cbrt(3 * volume / (4 * PI));
  let lo = freeRadius, hi = 2 * freeRadius;
  if (height >= freeRadius) hi = lo;
  else {
    for (let i = 0; i < 80; i++) {
      const mid = lo + (hi - lo) / 2;
      if (mid === lo || mid === hi) break;
      if (massCapVolume(mid, height) < volume) lo = mid; else hi = mid;
    }
  }
  const radius = lo + (hi - lo) / 2;
  return Object.freeze({ center: Object.freeze([...center]), floorY, height,
    targetVolumeM3: volume, radiusM: radius, freeRadiusM: freeRadius,
    actualVolumeM3: massCapVolume(radius, height),
    // Numerical f64 bracket, not a directed interval certificate.
    numericalRadiusBracket: Object.freeze([lo, hi]),
  });
}

/** Plane-clipped analytic scalar bypasses lattice phase entirely. */
export function sampleMassCapDrop(drop, point) {
  if (!Array.isArray(point) || point.length !== 3 || Array.from(point).some(v => !Number.isFinite(v))) {
    throw new RangeError('finite drop query required');
  }
  return Math.min(drop.radiusM - Math.hypot(...point.map((v, k) => v - drop.center[k])), point[1] - drop.floorY);
}

export function packMassCapDropInput(drop) {
  return new Float32Array([...drop.center, drop.floorY, drop.targetVolumeM3, 0, 0, 0]);
}

export function validateMassCapGpuRecord(drop, record) {
  if (!(record instanceof Float32Array) || record.length !== 4 || !record.every(Number.isFinite)
    || record[3] !== 1 || !(record[0] > 0 && record[0] <= 1)
    || !(record[2] >= 0 && record[2] <= 2e-5)) throw new Error('invalid mass cap GPU record');
  const radiusError=Math.abs(record[0]/drop.radiusM-1);
  const volumeError=Math.abs(massCapVolume(record[0],drop.height)/drop.targetVolumeM3-1);
  const achievedError=Math.abs(record[1]/drop.targetVolumeM3-1);
  if(radiusError>2e-5 || volumeError>2e-5 || achievedError>2e-5
    || Math.abs(record[2]-achievedError)>2e-7) throw new Error('mass cap GPU volume agreement fails');
  return {radiusError,volumeError};
}
