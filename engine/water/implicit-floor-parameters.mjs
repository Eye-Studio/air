import { packBoundaryEnergyParameters } from './boundary-energy-parameters.mjs';

export const IMPLICIT_FLOOR_AXIS = 9;
export const IMPLICIT_FLOOR_SLOTS = IMPLICIT_FLOOR_AXIS ** 3;
export const IMPLICIT_FLOOR_MAX_REAL = 2048;
export const IMPLICIT_FLOOR_MAX_FLUID = 512;
export const IMPLICIT_FLOOR_ENTRIES = Object.freeze([
  'clearImplicitFloor', 'densityImplicitReal', 'densityImplicitFloor',
  'forceImplicitFloor', 'publishImplicitFloor',
]);

/** Frozen world-local real F/glass geometry; virtual floor nodes are not counts. */
export function packImplicitFloorParameters({ countF, countB, capacity, maxRealVisits = capacity,
  spacing, epsilon = .05, gammaFV, gammaFB, gammaBV, gammaBF, floorY, anchorXZ = [0, 0] } = {}) {
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (!integer(capacity, 1, IMPLICIT_FLOOR_MAX_REAL) || !integer(countF, 0, IMPLICIT_FLOOR_MAX_FLUID)
    || !integer(countB, 0, capacity) || countF + countB > capacity)
    throw RangeError('implicit floor real count/capacity');
  if (!integer(maxRealVisits, 1, capacity) || countF + countB > maxRealVisits)
    throw RangeError('implicit floor real visit budget');
  if ((!Array.isArray(anchorXZ) && !ArrayBuffer.isView(anchorXZ)) || anchorXZ.length !== 2)
    throw TypeError('implicit floor anchorXZ');
  const raw = [floorY, ...anchorXZ];
  if (!raw.every(v => typeof v === 'number' && Number.isFinite(v)))
    throw TypeError('implicit floor finite floor metrics');
  const metrics = raw.map(Math.fround);
  if (raw.some(v => Math.abs(v) > 4096) || metrics.some(v => Math.abs(v) > 4096))
    throw RangeError('implicit floor local floor metrics');
  const base = packBoundaryEnergyParameters(0, 0, {
    spacing, epsilon, gammaFV, gammaFB, gammaBV, gammaBF,
  });
  const words = new Uint32Array(24);
  words.set(base);
  const floats = new Float32Array(words.buffer);
  const s = floats[4];
  if (s < Math.fround(1e-5) || s > 1
    || s < 32 * 2 ** -23 * Math.max(...metrics.map(Math.abs)))
    throw RangeError('implicit floor spacing/frame precision');
  words.set([countF, countB, maxRealVisits, 0]);
  floats.set([...metrics, 0], 16);
  words.set([capacity, IMPLICIT_FLOOR_SLOTS, 0, 0], 20);
  return words;
}
