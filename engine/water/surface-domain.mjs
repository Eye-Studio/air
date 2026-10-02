import { createLiquidSurfaceSpec, packLiquidSurfaceParameters } from './surface-field.mjs';

const f32 = Math.fround;
function outward(value, lower) {
  const rounded = f32(value);
  if (lower ? rounded <= value : rounded >= value) return rounded;
  const floats = new Float32Array([rounded]), bits = new Uint32Array(floats.buffer);
  if (rounded === 0) bits[0] = lower ? 0x80000001 : 1;
  else bits[0] += (rounded > 0) === lower ? -1 : 1;
  return floats[0];
}

/**
 * Bounded fixed-resolution recentering of a liquid surface grid onto local
 * particle support. Preserves step/dimensions exactly; never coarsens to fit.
 * Not an unlimited spill domain and not a GPU runtime entry.
 */
export function fitLiquidSurfaceDomain(positions, spec) {
  if (!(positions instanceof Float32Array) || positions.length % 4 || positions.length / 4 > 8192
    || !positions.every(Number.isFinite)) {
    throw new TypeError('surface particles require finite local vec4 f32');
  }
  const count = positions.length >> 2;
  packLiquidSurfaceParameters(spec, count);
  if (count === 0) return spec;

  const support = spec.support;
  const min = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    let lower = Infinity;
    let upper = -Infinity;
    for (let i = 0; i < count; i++) {
      const p = positions[i * 4 + k];
      lower = Math.min(lower, outward(p - support, true));
      upper = Math.max(upper, outward(p + support, false));
    }
    const step = spec.step[k];
    const dims = spec.dimensions[k];
    let gridMin = f32(Math.floor(f32(lower / step)) * step);
    if (gridMin > lower) gridMin = f32(gridMin - step);
    if (f32(gridMin + f32(step * (dims - 1))) < upper) gridMin = lower;
    if (!(f32(gridMin + f32(step * (dims - 1))) >= upper)) {
      throw new RangeError('surface domain capacity exceeded');
    }
    min[k] = gridMin;
  }

  return createLiquidSurfaceSpec({
    min,
    step: [...spec.step],
    dimensions: [...spec.dimensions],
    support: spec.support,
    particleVolume: spec.particleVolume,
    isoLevel: spec.isoLevel,
    bucketCount: spec.bucketCount,
    maxVisits: spec.maxVisits,
  });
}
