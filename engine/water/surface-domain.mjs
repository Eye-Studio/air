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

function particleBounds(positions, spec) {
  if (!(positions instanceof Float32Array) || positions.length % 4 || positions.length / 4 > 8192
    || !positions.every(Number.isFinite)) {
    throw new TypeError('surface particles require finite local vec4 f32');
  }
  packLiquidSurfaceParameters(spec, positions.length / 4);
  const lower = [Infinity, Infinity, Infinity], upper = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      lower[k] = Math.min(lower[k], outward(positions[i + k] - spec.support, true));
      upper[k] = Math.max(upper[k], outward(positions[i + k] + spec.support, false));
    }
  }
  return { lower, upper };
}

/** Independent CPU sizing oracle. Not a GPU specification or runtime upload. */
export function planLiquidSurfaceGrowth(positions, spec, { nodeCapacity = 1048576, maxAxis = 1024 } = {}) {
  if (!Number.isInteger(nodeCapacity) || nodeCapacity < 8 || nodeCapacity > 1048576
    || !Number.isInteger(maxAxis) || maxAxis < 2 || maxAxis > 1024) {
    throw new RangeError('invalid surface growth capacity');
  }
  const { lower, upper } = particleBounds(positions, spec);
  const min = [...spec.min], dimensions = [...spec.dimensions], max = [...spec.max];
  if (positions.length) {
    const sizeAxis = (k, snapped) => {
      const step = spec.step[k];
      let origin = snapped ? f32(Math.floor(f32(lower[k] / step)) * step) : lower[k];
      if (origin > lower[k]) origin = f32(origin - step);
      let size = Math.max(2, Math.ceil((upper[k] - origin) / step) + 1);
      const endpoint = n => f32(origin + f32(step * (n - 1)));
      // Size for the actual f32 lattice, not only its ideal f64 extent.
      if (size > maxAxis && endpoint(maxAxis) >= upper[k]) size = maxAxis;
      while (size > 2 && size <= maxAxis && endpoint(size - 1) >= upper[k]) size--;
      // f32 multiply/add may round the last node inward despite the f64 ceil.
      while (size <= maxAxis && endpoint(size) < upper[k]) size++;
      return { origin, size };
    };
    const fits = axes => axes.every((a, k) => {
      if (!Number.isFinite(a.origin) || !Number.isInteger(a.size) || a.size > maxAxis) return false;
      const end = f32(a.origin + f32(spec.step[k] * (a.size - 1)));
      if ([a.origin, end].some(n => !Number.isFinite(n) || Math.abs(n) > 4096
        || Math.abs(Math.floor(n / spec.support)) > 4096)) return false;
      for (let i = 1; i < a.size; i++) {
        if (!(f32(a.origin + f32(spec.step[k] * i)) > f32(a.origin + f32(spec.step[k] * (i - 1))))) return false;
      }
      return true;
    }) && axes.reduce((n, a) => n * a.size, 1) <= nodeCapacity;
    let axes = [0, 1, 2].map(k => sizeAxis(k, true));
    // Snapping is optional: it must not consume an otherwise feasible capacity.
    if (!fits(axes)) axes = [0, 1, 2].map(k => sizeAxis(k, false));
    if (!fits(axes)) throw new RangeError('surface growth capacity or local hash range exceeded');
    for (let k = 0; k < 3; k++) {
      const { origin, size } = axes[k], step = spec.step[k];
      min[k] = origin;
      dimensions[k] = size;
      max[k] = f32(origin + f32(step * (size - 1)));
      for (let i = 1; i < size; i++) {
        if (!(f32(origin + f32(step * i)) > f32(origin + f32(step * (i - 1))))) {
          throw new RangeError('surface growth adjacent nodes collapse in f32');
        }
      }
    }
  }
  const nodeCount = dimensions.reduce((a, b) => a * b, 1);
  if (dimensions.some(n => n > maxAxis) || nodeCount > nodeCapacity) throw new RangeError('surface growth node capacity exceeded');
  if ([...min, ...max].some(n => !Number.isFinite(n) || Math.abs(n) > 4096
    || Math.abs(Math.floor(n / spec.support)) > 4096)) throw new RangeError('surface growth exceeds local hash range');
  return Object.freeze({ min: Object.freeze(min), max: Object.freeze(max),
    dimensions: Object.freeze(dimensions), step: spec.step, nodeCount, nodeCapacity });
}

/**
 * Bounded fixed-resolution recentering of a liquid surface grid onto local
 * particle support. Preserves step/dimensions exactly; never coarsens to fit.
 * Not an unlimited spill domain and not a GPU runtime entry.
 */
export function fitLiquidSurfaceDomain(positions, spec) {
  const bounds = particleBounds(positions, spec);
  const count = positions.length >> 2;
  if (count === 0) return spec;

  const min = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const lower = bounds.lower[k], upper = bounds.upper[k];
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
