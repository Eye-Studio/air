const LOCAL = 4096;
const DEFAULT_VISITS = 2_000_000;
const MAX_VISITS = 10_000_000;
const DEFAULT_SAMPLES = 32768;
const MAX_SAMPLES = 65536;
const MAX_FLUID = 512;
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const RANGE_GUARD = 2;
const CLOSED_RADIUS_ULPS = 8;

function requireTypedVec4(positions) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array)
    || positions.length % 4)
    throw new TypeError('floor boundary local vec4 positions');
}

function requireCount(count, capacity) {
  if (!Number.isInteger(count) || count < 0 || count > MAX_FLUID || count > capacity)
    throw new RangeError('floor boundary fluid count');
}

function requireBudget(value, fallback, ceiling, label) {
  const n = value == null ? fallback : value;
  if (!Number.isInteger(n) || n < 0 || n > ceiling)
    throw new RangeError(`floor boundary ${label}`);
  return n;
}

function requireScalar(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new TypeError(`floor boundary ${label}`);
  return value;
}

function requireAnchor(anchorXZ) {
  if (anchorXZ == null) return [0, 0];
  if (!Array.isArray(anchorXZ) && !(ArrayBuffer.isView(anchorXZ)))
    throw new TypeError('floor boundary anchorXZ');
  if (anchorXZ.length !== 2
    || ![anchorXZ[0], anchorXZ[1]].every(v => typeof v === 'number' && Number.isFinite(v)))
    throw new TypeError('floor boundary anchorXZ');
  return [anchorXZ[0], anchorXZ[1]];
}

function requireIndex(value) {
  if (!Number.isSafeInteger(value) || value < INT32_MIN || value > INT32_MAX)
    throw new RangeError('floor boundary sample index');
  return value;
}

function closedBall(dx, dy, dz, radius) {
  return Math.hypot(dx, dy, dz) <= radius * (1 + CLOSED_RADIUS_ULPS * Number.EPSILON);
}

function latticeRange(center, origin, radius, spacing, sign) {
  const relative = sign > 0 ? center - origin : origin - center;
  const lo = (relative - radius) / spacing - 0.5;
  const hi = (relative + radius) / spacing - 0.5;
  if (![lo, hi].every(Number.isFinite)) throw new RangeError('floor boundary sample index');
  const start = requireIndex(Math.floor(Math.min(lo, hi)) - RANGE_GUARD);
  const end = requireIndex(Math.ceil(Math.max(lo, hi)) + RANGE_GUARD);
  return [start, end];
}

/**
 * CPU staging of fixed half-space floor voxels for later CSR, not wetting.
 * y<=floorY, centers x=ax+(ix+.5)*s, z likewise, y=floorY-(iy+.5)*s, iy>=0.
 * Emits unique solids within closed 2h of any fluid using returned f64 centers
 * (8epsilon relative-radius admission band); that two-support halo
 * makes every solid neighbor (within h) of every active F-solid sample
 * (within h of F) resident by triangle inequality. Outer-B kernel completeness
 * is not an infinite-floor energy claim. Local meters only; no world origin.
 */
export function stageFloorBoundarySamples(positions, options = {}) {
  requireTypedVec4(positions);
  const count = options.count == null ? positions.length / 4 : options.count;
  requireCount(count, positions.length / 4);
  for (let i = 0; i < count * 4; i++) {
    if (!Number.isFinite(positions[i]))
      throw new TypeError('floor boundary local vec4 positions');
    if (i % 4 !== 3 && Math.abs(positions[i]) > LOCAL)
      throw new TypeError('floor boundary local vec4 positions');
  }
  const floorY = requireScalar(options.floorY, 'floorY');
  if (Math.abs(floorY) > LOCAL) throw new RangeError('floor boundary floorY local range');
  const rawSpacing = requireScalar(options.spacing, 'spacing');
  const spacing = Math.fround(rawSpacing);
  if (!(spacing > 0) || !Number.isFinite(spacing))
    throw new RangeError('floor boundary spacing');
  const support = 3 * spacing;
  const volume = spacing * spacing * spacing;
  if (!(support > 0) || !Number.isFinite(support) || !Number.isFinite(volume) || !(volume > 0))
    throw new RangeError('floor boundary spacing');
  const [anchorX, anchorZ] = requireAnchor(options.anchorXZ);
  if (Math.abs(anchorX) > LOCAL || Math.abs(anchorZ) > LOCAL)
    throw new RangeError('floor boundary anchor local range');
  let frameMagnitude = Math.max(Math.abs(floorY), Math.abs(anchorX), Math.abs(anchorZ));
  for (let i = 0; i < count * 4; i++) {
    if (i % 4 !== 3) frameMagnitude = Math.max(frameMagnitude, Math.abs(positions[i]));
  }
  // The returned f64 lattice must resolve voxel centers, not just its indices.
  if (spacing < 32 * Number.EPSILON * frameMagnitude)
    throw new RangeError('floor boundary spacing/origin precision');
  const maxVisits = requireBudget(options.maxVisits, DEFAULT_VISITS, MAX_VISITS, 'maxVisits');
  const maxSamples = requireBudget(options.maxSamples, DEFAULT_SAMPLES, MAX_SAMPLES, 'maxSamples');
  const radius = 2 * support;
  const selected = new Map();
  let visited = 0;
  const sample = (ix, iy, iz) => [
    anchorX + (ix + 0.5) * spacing,
    floorY - (iy + 0.5) * spacing,
    anchorZ + (iz + 0.5) * spacing,
  ];
  for (let i = 0; i < count; i++) {
    const fx = +positions[i * 4], fy = +positions[i * 4 + 1], fz = +positions[i * 4 + 2];
    const [ix0, ix1] = latticeRange(fx, anchorX, radius, spacing, 1);
    const [iz0, iz1] = latticeRange(fz, anchorZ, radius, spacing, 1);
    let [iy0, iy1] = latticeRange(fy, floorY, radius, spacing, -1);
    iy0 = Math.max(0, iy0);
    if (iy0 > iy1) continue;
    requireIndex(iy0);
    requireIndex(iy1);
    const nx = ix1 - ix0 + 1, ny = iy1 - iy0 + 1, nz = iz1 - iz0 + 1;
    if (![nx, ny, nz].every(n => Number.isSafeInteger(n) && n > 0)
      || nx > maxVisits / ny || nz > maxVisits / (nx * ny)
      || visited > maxVisits - nx * ny * nz)
      throw new RangeError('floor boundary visit budget');
    visited += nx * ny * nz;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          requireIndex(ix); requireIndex(iy); requireIndex(iz);
          const [x, y, z] = sample(ix, iy, iz);
          if (![x, y, z].every(Number.isFinite))
            throw new RangeError('floor boundary sample coordinate');
          // Consumers evaluate forces on these rounded centers, not ideal offsets.
          if (!closedBall(x - fx, y - fy, z - fz, radius)) continue;
          if (Math.abs(x) > LOCAL || Math.abs(y) > LOCAL || Math.abs(z) > LOCAL)
            throw new RangeError('floor boundary sample coordinate');
          const key = `${ix},${iy},${iz}`;
          if (selected.has(key)) continue;
          if (selected.size >= maxSamples)
            throw new RangeError('floor boundary sample budget');
          selected.set(key, [ix, iy, iz, x, y, z]);
        }
      }
    }
  }
  const order = [...selected.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const index = new Int32Array(order.length * 3);
  const out = new Float64Array(order.length * 4);
  for (let i = 0; i < order.length; i++) {
    const [ix, iy, iz, x, y, z] = order[i];
    index.set([ix, iy, iz], i * 3);
    out.set([x, y, z, 1], i * 4);
  }
  return Object.freeze({
    positions: out, index, spacing, support, volume, visited, count: order.length,
  });
}
