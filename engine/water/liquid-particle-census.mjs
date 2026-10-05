/** Diagnostic active-prefix census. Particle volume is not rendered surface volume. */
export function censusLiquidParticles({ positions, velocities, count, floorY,
  radiusM, toleranceM, supportRadiusM, particleMassKg, particleVolumeM3 } = {}) {
  if (!Number.isSafeInteger(count) || count < 0
    || !(positions instanceof Float32Array) || positions.length < count * 4
    || !(velocities instanceof Float32Array) || velocities.length < count * 4)
    throw TypeError('liquid census requires complete active position/velocity prefixes');
  if (![floorY, toleranceM].every(Number.isFinite) || toleranceM < 0
    || ![radiusM, supportRadiusM, particleMassKg, particleVolumeM3]
      .every(value => Number.isFinite(value) && value > 0))
    throw RangeError('liquid census requires finite physical meter/kg/volume parameters');
  const massKg = count * particleMassKg, representedVolumeM3 = count * particleVolumeM3;
  if (!Number.isFinite(massKg) || !Number.isFinite(representedVolumeM3))
    throw RangeError('liquid census physical totals overflow');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let floorTouch = 0, belowFloor = 0, maxSpeedMps = 0;
  for (let i = 0; i < count; i++) {
    const at = i * 4;
    for (let k = 0; k < 3; k++) {
      const p = positions[at + k], v = velocities[at + k];
      if (!Number.isFinite(p) || !Number.isFinite(v))
        throw RangeError(`liquid census nonfinite active particle ${i} axis ${k}`);
      min[k] = Math.min(min[k], p); max[k] = Math.max(max[k], p);
    }
    if (positions[at + 1] <= floorY + radiusM + toleranceM) floorTouch++;
    if (positions[at + 1] - radiusM < floorY - toleranceM) belowFloor++;
    maxSpeedMps = Math.max(maxSpeedMps,
      Math.hypot(velocities[at], velocities[at + 1], velocities[at + 2]));
  }
  const freeze = array => Object.freeze(array);
  const centers = count ? Object.freeze({ min: freeze(min), max: freeze(max) }) : null;
  const support = count ? Object.freeze({
    min: freeze(min.map(v => v - supportRadiusM)),
    max: freeze(max.map(v => v + supportRadiusM)),
  }) : null;
  return Object.freeze({ count, massKg, representedVolumeM3, floorTouch, belowFloor,
    maxSpeedMps, centers, support,
    scope: 'diagnostic particle mass/support, not a visible-volume or puddle certificate' });
}
