const LOCAL = 4096;
const MAX_COUNT = 65536;
const DEFAULT_EDGES = 8_000_000;
const MAX_EDGES = 16_000_000;
const DEFAULT_VISITS = 128_000_000;
const MAX_VISITS = 256_000_000;
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const BOUNDARY_GUARD = 64 * Number.EPSILON;

function requireTypedVec4(positions, label) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array)
    || positions.length % 4)
    throw new TypeError(`${label} local vec4 positions`);
}

function requireCount(count, capacity, label) {
  if (!Number.isInteger(count) || count < 0 || count > MAX_COUNT || count > capacity)
    throw new RangeError(`${label} active count`);
}

function requireBudget(value, fallback, ceiling, label) {
  const n = value == null ? fallback : value;
  if (!Number.isInteger(n) || n < 0 || n > ceiling)
    throw new RangeError(`boundary energy neighborhood ${label}`);
  return n;
}

function requireIndex(value) {
  if (!Number.isSafeInteger(value) || value < INT32_MIN || value > INT32_MAX)
    throw new RangeError('boundary energy neighborhood grid index');
  return value;
}

function copyActive(source, count, target, offset) {
  for (let i = 0; i < count * 4; i++) {
    const value = +source[i];
    if (!Number.isFinite(value))
      throw new TypeError('boundary energy neighborhood local vec4 positions');
    if (i % 4 !== 3 && Math.abs(value) > LOCAL)
      throw new TypeError('boundary energy neighborhood local vec4 positions');
    target[offset + i] = value;
  }
}

function cellCoordinate(position, support) {
  const scaled = position / support;
  if (!Number.isFinite(scaled))
    throw new RangeError('boundary energy neighborhood grid index');
  return requireIndex(Math.floor(scaled));
}

function queryRange(position, support) {
  const scaled = position / support;
  if (!Number.isFinite(scaled))
    throw new RangeError('boundary energy neighborhood grid index');
  const cell = requireIndex(Math.floor(scaled));
  const fraction = scaled - cell;
  const guard = BOUNDARY_GUARD * Math.max(1, Math.abs(scaled));
  let lo = cell - 1, hi = cell + 1;
  if (fraction <= guard) lo -= 1;
  if (1 - fraction <= guard) hi += 1;
  requireIndex(lo);
  requireIndex(hi);
  return [lo, hi];
}

function cellKey(ix, iy, iz) {
  return `${ix},${iy},${iz}`;
}

/**
 * CPU spatial-grid CSR for future shared fluid/solid energy, not wetting,
 * pressure, CCD or physics-runtime acceptance. Combined ids are F then B in
 * a private f64 copy. Self is included; pairwise membership is the closed
 * ball Math.hypot(returned i, returned j) <= supplied support. Cell width
 * equals support; queries cover the 27-cell stencil plus an f64 face guard.
 * Overflow/invalid input fails closed with no truncated neighbor list.
 */
export function buildBoundaryEnergyNeighborhood(fluidF, boundaryB, options = {}) {
  requireTypedVec4(fluidF, 'boundary energy neighborhood fluid');
  requireTypedVec4(boundaryB, 'boundary energy neighborhood boundary');
  const countF = options.countF == null ? fluidF.length / 4 : options.countF;
  const countB = options.countB == null ? boundaryB.length / 4 : options.countB;
  requireCount(countF, fluidF.length / 4, 'boundary energy neighborhood fluid');
  requireCount(countB, boundaryB.length / 4, 'boundary energy neighborhood boundary');
  const n = countF + countB;
  if (n > MAX_COUNT) throw new RangeError('boundary energy neighborhood combined count');
  const support = options.support;
  if (typeof support !== 'number' || !Number.isFinite(support) || !(support > 0))
    throw new TypeError('boundary energy neighborhood support');
  const maxEdges = requireBudget(options.maxEdges, DEFAULT_EDGES, MAX_EDGES, 'maxEdges');
  const maxVisits = requireBudget(options.maxVisits, DEFAULT_VISITS, MAX_VISITS, 'maxVisits');

  const positions = new Float64Array(n * 4);
  copyActive(fluidF, countF, positions, 0);
  copyActive(boundaryB, countB, positions, countF * 4);

  const cells = new Map();
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const key = cellKey(
      cellCoordinate(positions[o], support),
      cellCoordinate(positions[o + 1], support),
      cellCoordinate(positions[o + 2], support));
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(i);
  }

  const rows = new Array(n);
  let visited = 0;
  let edgeCount = 0;
  for (let i = 0; i < n; i++) {
    const ox = positions[i * 4], oy = positions[i * 4 + 1], oz = positions[i * 4 + 2];
    const [x0, x1] = queryRange(ox, support);
    const [y0, y1] = queryRange(oy, support);
    const [z0, z1] = queryRange(oz, support);
    const row = [];
    for (let iz = z0; iz <= z1; iz++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let ix = x0; ix <= x1; ix++) {
          const bucket = cells.get(cellKey(ix, iy, iz));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            if (visited >= maxVisits)
              throw new RangeError('boundary energy neighborhood visit budget');
            visited++;
            const j = bucket[b];
            const dx = ox - positions[j * 4];
            const dy = oy - positions[j * 4 + 1];
            const dz = oz - positions[j * 4 + 2];
            if (Math.hypot(dx, dy, dz) <= support) row.push(j);
          }
        }
      }
    }
    row.sort((a, b) => a - b);
    for (let k = 1; k < row.length; k++) {
      if (row[k] === row[k - 1])
        throw new RangeError('boundary energy neighborhood duplicate neighbor');
    }
    edgeCount += row.length;
    if (edgeCount > maxEdges)
      throw new RangeError('boundary energy neighborhood edge budget');
    rows[i] = row;
  }

  const offsets = new Uint32Array(n + 1);
  const neighbors = new Uint32Array(edgeCount);
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    offsets[i] = cursor;
    const row = rows[i];
    for (let k = 0; k < row.length; k++) neighbors[cursor++] = row[k];
  }
  offsets[n] = cursor;

  return Object.freeze({
    positions,
    offsets,
    neighbors,
    countF,
    countB,
    support,
    visited,
  });
}
