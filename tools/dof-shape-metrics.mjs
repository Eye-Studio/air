// Point-spread diagnostics, independent of energy/centroid acceptance.
export function measureDofShape({ width, height, values, reference, center, radius } = {}) {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1 ||
      width * height > 65536 || !Array.isArray(center) || center.length !== 2 ||
      !center.every(Number.isFinite) || center[0] < 0 || center[0] >= width || center[1] < 0 || center[1] >= height ||
      !(radius >= 8 && radius <= 32)) throw RangeError('Invalid disc geometry');
  const count = width * height;
  for (const plane of [values, reference]) {
    if (!(plane instanceof Float64Array) || plane.length !== count ||
        typeof SharedArrayBuffer !== 'undefined' && plane.buffer instanceof SharedArrayBuffer ||
        !plane.every(v => Number.isFinite(v) && v >= 0)) throw TypeError('Require finite nonnegative unshared Float64 planes');
  }
  const mass = values.reduce((a, b) => a + b, 0), referenceMass = reference.reduce((a, b) => a + b, 0);
  if (!(referenceMass > 0) || !Number.isFinite(referenceMass) || !Number.isFinite(mass)) throw RangeError('Invalid disc mass');
  let normalizedL1 = 0, corePixels = 0, darkCorePixels = 0;
  // Stay well inside the aperture edge, where pixel integration cannot explain holes.
  const coreRadius = radius * 0.5 * 0.75;
  for (let p = 0; p < count; p++) {
    const expected = reference[p] / referenceMass, actual = mass > 0 ? values[p] / mass : 0;
    normalizedL1 += Math.abs(actual - expected);
    const dx = p % width - center[0], dy = Math.floor(p / width) - center[1];
    if (expected > 0 && dx * dx + dy * dy <= coreRadius * coreRadius) {
      corePixels++;
      if (actual < expected * 0.1) darkCorePixels++;
    }
  }
  if (!corePixels) throw RangeError('Disc core is outside the image');
  return { mass, referenceMass, normalizedL1, corePixels, darkCorePixels,
    darkCoreFraction: darkCorePixels / corePixels };
}

export function assessDofShape(metrics) {
  const limits = { normalizedL1: 0.25, darkCoreFraction: 0.05 };
  if (!metrics || !Number.isFinite(metrics.normalizedL1) || metrics.normalizedL1 < 0 ||
      !Number.isFinite(metrics.darkCoreFraction) || metrics.darkCoreFraction < 0 || metrics.darkCoreFraction > 1)
    throw TypeError('Invalid shape metrics');
  return { passed: metrics.normalizedL1 <= limits.normalizedL1 && metrics.darkCoreFraction <= limits.darkCoreFraction,
    limits, metrics };
}
