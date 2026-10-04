// PBF artificial pressure (Macklin/Muller eqs.13-14), not physical surface tension.
// beta is dimensionless; beta*h^2 has the same m^2 units as the density lambda.
export const PBF_PRESSURE = Object.freeze({ maxStrength: .01, referenceFraction: .3, exponent: 4 });
const minNormal = 2 ** -126;

export function normalizePressureStrength(value = 0, h) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > PBF_PRESSURE.maxStrength) {
    throw new RangeError('pressureStrength must be finite in [0,0.01]');
  }
  const rounded = Math.fround(value);
  if (value > 0 && rounded < minNormal) throw new RangeError('pressureStrength underflows the GPU contract');
  if (rounded > 0 && h !== undefined) {
    const gpuH = Math.fround(h), h2 = Math.fround(gpuH * gpuH);
    const scale = Math.fround(rounded * h2);
    if (!(gpuH > 0) || !Number.isFinite(scale) || scale < minNormal) {
      throw new RangeError('pressureStrength*h^2 exceeds the GPU numerical range');
    }
  }
  return rounded;
}

/** Pure bounded-pair term; callers validate strength and kernel metrics once. */
export function pbfArtificialPressure(r2, h2, strength) {
  if (strength === 0 || !(r2 >= 0) || r2 >= h2) return 0;
  const base = (1 - r2 / h2) / (1 - PBF_PRESSURE.referenceFraction ** 2);
  const ratio = base * base * base;
  const square = ratio * ratio;
  return -strength * h2 * square * square;
}
