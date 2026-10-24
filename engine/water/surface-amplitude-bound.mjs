/**
 * Ideal spectral component bound in the seed's displacement units, using the
 * normalized inverse FFT: sum(2 * hypot(real, imaginary) / size^2).
 * Bounds height and each horizontal component for |choppiness| <= 1.
 * No symmetry or zero-DC requirement is imposed. This does not infer the actual
 * medium at any point. Safety margins for f32 FFT/rephase error are caller-owned.
 */
export function computeWaterSurfaceAmplitudeBound(seed) {
  const size = seed?.size;
  if (!Number.isSafeInteger(size) || size < 4 || size > 1024 || (size & (size - 1)) !== 0)
    throw RangeError('water surface amplitude bound size must be a power of two in 4..1024');
  const data = seed.data, count = size * size;
  if (!(data instanceof Float32Array) || data.length !== 4 * count)
    throw RangeError('water surface amplitude bound data type or length');
  let bound = 0;
  for (let i = 0; i < count; i++) {
    const offset = 4 * i;
    for (let component = 0; component < 4; component++) {
      if (!Number.isFinite(data[offset + component]))
        throw RangeError('water surface amplitude bound data must be finite');
    }
    bound += 2 * Math.hypot(data[offset], data[offset + 1]) / count;
  }
  if (!Number.isFinite(bound)) throw RangeError('water surface amplitude bound overflow');
  return bound;
}
