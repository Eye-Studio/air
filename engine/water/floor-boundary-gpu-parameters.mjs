export const FLOOR_CANDIDATES_PER_AXIS = 18;
export const FLOOR_CANDIDATES_PER_PARTICLE = FLOOR_CANDIDATES_PER_AXIS ** 3;
export const FLOOR_BOUNDARY_ENTRIES = Object.freeze([
  'clearFloor', 'enumerateFloor', 'linkFloor', 'selectFloor', 'publishFloor',
]);

/** Immutable dispatch ABI for local floor quadrature, not a fluid/wetting solver. */
export function packFloorBoundaryParameters({ count, fluidCapacity, hashCapacity = 65536,
  sampleCapacity = 65536, maxChain = 8192, spacing, floorY, anchorXZ = [0, 0] }) {
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (!integer(fluidCapacity, 1, 512) || !integer(count, 0, fluidCapacity))
    throw RangeError('floor GPU fluid count/capacity');
  if (!integer(hashCapacity, 64, 1048576) || (hashCapacity & (hashCapacity - 1)) !== 0)
    throw RangeError('floor GPU hash capacity');
  if (!integer(sampleCapacity, 1, 65536) || !integer(maxChain, 1, 65536))
    throw RangeError('floor GPU sample/chain budget');
  if ((!Array.isArray(anchorXZ) && !ArrayBuffer.isView(anchorXZ)) || anchorXZ.length !== 2)
    throw TypeError('floor GPU anchor');
  const values = [spacing, floorY, ...anchorXZ];
  if (!values.every(v => typeof v === 'number' && Number.isFinite(v)))
    throw TypeError('floor GPU finite metrics');
  const metrics = values.map(Math.fround);
  // Limit local precision explicitly instead of claiming arbitrary-scale coverage.
  if (!(metrics[0] >= Math.fround(1e-5) && metrics[0] <= 1)
    || metrics.slice(1).some(v => Math.abs(v) > 4096))
    throw RangeError('floor GPU local metrics');
  if (metrics[0] < 32 * 2 ** -23 * Math.max(...metrics.slice(1).map(Math.abs)))
    throw RangeError('floor GPU spacing/frame precision');
  const words = new Uint32Array(16), floats = new Float32Array(words.buffer);
  words.set([count, fluidCapacity * FLOOR_CANDIDATES_PER_PARTICLE, hashCapacity, sampleCapacity]);
  floats.set(metrics, 4);
  words.set([FLOOR_CANDIDATES_PER_AXIS, maxChain, 0, 0], 8);
  return words;
}
