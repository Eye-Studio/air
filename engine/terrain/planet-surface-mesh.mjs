import { CUBE_FACES as FACES, cubePoint } from '../geometry/cube-sphere.mjs';
const DEG = 180 / Math.PI;
function data(record, key) {
  const property = record && typeof record === 'object' && Object.getOwnPropertyDescriptor(record, key);
  if (!property || !Object.hasOwn(property, 'value')) throw TypeError('Planet mesh data property required: ' + key);
  return property.value;
}
/** Geometry foundation only: planar triangles approximate the sampled radial
 * field, not its canonical bilinear surface or physics/visibility authority.
 * The caller supplies a stable published composed-relief generation. Nothing
 * here acquires data, chooses LOD, supplies normals or certifies mesh error.
 * Packing error measures local f64 -> f32 only, not source/triangle error.
 */
export function createPlanetSurfaceCellMesh({ cell, radius, relief, generation, cells = 16, edgeRefinement = {}, bodySplit = false } = {}) {
  const face = data(cell, 'face'), level = data(cell, 'level'), x = data(cell, 'x'), y = data(cell, 'y');
  if (!FACES.includes(face) || !Number.isInteger(level) || level < 0 || level > 30) throw RangeError('Planet mesh cell face/level');
  const grid = 2 ** level;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= grid || y >= grid) throw RangeError('Planet mesh cell address');
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0) throw RangeError('Planet mesh radius');
  if (!Number.isInteger(cells) || cells < 2 || cells > 256 || (cells & (cells - 1)) !== 0) throw RangeError('Planet mesh cell allocation budget');
  if (typeof bodySplit !== 'boolean') throw TypeError('Planet mesh bodySplit flag');
  if (!edgeRefinement || typeof edgeRefinement !== 'object' || Array.isArray(edgeRefinement)) throw TypeError('Planet mesh edge refinement');
  const edges = {};
  for (const side of ['minU', 'maxU', 'minV', 'maxV']) {
    const descriptor = Object.getOwnPropertyDescriptor(edgeRefinement, side);
    if (descriptor && (!Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'boolean')) {
      throw TypeError('Planet mesh edge refinement boolean data required');
    }
    edges[side] = descriptor?.value ?? false;
  }
  const stitched = Object.values(edges).some(Boolean);
  if (stitched && cells > 128) throw RangeError('Planet mesh stitched cell allocation budget');
  if (typeof generation !== 'string' || !generation.trim() || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) {
    throw TypeError('Planet mesh generation string required');
  }
  if (data(relief, 'verticalCrs') !== 3855) throw TypeError('Planet mesh relief must be EPSG:3855');
  const sampleHeight = data(relief, 'sampleHeight');
  if (typeof sampleHeight !== 'function') throw TypeError('Planet mesh sampleHeight callback required');
  const count = cells + 1, capacity = count * count + (stitched ? 8 * cells : 0);
  let vertexCount = count * count;
  const heights = new Float64Array(capacity), source = new Float64Array(capacity * 3);
  const positions = new Float32Array(capacity * 3);
  const bodyHigh = bodySplit ? new Float32Array(capacity * 3) : null;
  const bodyLow = bodySplit ? new Float32Array(capacity * 3) : null;
  // grid*cells <= 2^38: dyadic global addresses remain exact Numbers, including
  // adjacent endpoints and compatible subdivisions at level30 (no bit truncation).
  const denominator = grid * cells, firstX = x * cells, firstY = y * cells;
  function writeVertex(vertex, i, j) {
    const u = 2 * ((firstX + i) / denominator) - 1, v = 2 * ((firstY + j) / denominator) - 1;
    const direction = cubePoint(face, u, v);
    for (let k = 0; k < 3; k++) if (direction[k] === 0) direction[k] = 0; // Canonical +0 across face seams.
    const length = Math.hypot(...direction);
    for (let k = 0; k < 3; k++) direction[k] /= length;
    const horizontal = Math.hypot(direction[0], direction[2]);
    const lat = horizontal < 1e-15 ? direction[1] >= 0 ? 90 : -90
      : Math.asin(Math.max(-1, Math.min(1, direction[1]))) * DEG;
    const rawLon = horizontal < 1e-15 ? 0 : Math.atan2(direction[0], direction[2]) * DEG;
    const lon = ((rawLon % 360 + 540) % 360) - 180;
    const height = sampleHeight.call(relief, lat === 0 ? 0 : lat, lon === 0 ? 0 : lon);
    if (height && typeof height.then === 'function') {
      Promise.resolve(height).catch(() => {});
      throw TypeError('Planet mesh relief sampling must be synchronous');
    }
    if (typeof height !== 'number' || !Number.isFinite(height)) throw TypeError('Planet mesh finite radial height required');
    const radial = radius + height;
    if (!Number.isFinite(radial) || radial <= 0) throw RangeError('Planet mesh radial domain');
    heights[vertex] = height;
    for (let k = 0; k < 3; k++) source[vertex * 3 + k] = direction[k] * radial;
  }
  for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) writeVertex(j * count + i, i, j);
  const extra = new Map(), topology = stitched ? [] : new Uint32Array(cells * cells * 6);
  let indexWrite = 0;
  function triangle(a, b, c) {
    if (stitched) topology.push(a, b, c);
    else { topology[indexWrite++] = a; topology[indexWrite++] = b; topology[indexWrite++] = c; }
  }
  function vertexAt(i, j) {
    if (Number.isInteger(i) && Number.isInteger(j)) return j * count + i;
    const key = (i * 2) + ':' + (j * 2);
    if (extra.has(key)) return extra.get(key);
    const index = vertexCount++;
    if (index >= capacity) throw RangeError('Planet mesh stitched vertex budget');
    writeVertex(index, i, j); extra.set(key, index); return index;
  }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const a = j * count + i, b = a + 1, c = a + count, d = c + 1;
    const minU = i === 0 && edges.minU, maxU = i === cells - 1 && edges.maxU;
    const minV = j === 0 && edges.minV, maxV = j === cells - 1 && edges.maxV;
    if (!minU && !maxU && !minV && !maxV) { triangle(a, b, c); triangle(b, d, c); continue; }
    // The coarse edge adopts the finer neighbor's exact dyadic samples. The
    // cell fan includes these extra endpoints; no skirts or overlapping shell.
    const boundary = [a];
    if (minV) boundary.push(vertexAt(i + .5, j));
    boundary.push(b);
    if (maxU) boundary.push(vertexAt(i + 1, j + .5));
    boundary.push(d);
    if (maxV) boundary.push(vertexAt(i + .5, j + 1));
    boundary.push(c);
    if (minU) boundary.push(vertexAt(i, j + .5));
    const center = vertexAt(i + .5, j + .5);
    for (let k = 0; k < boundary.length; k++) triangle(center, boundary[k], boundary[(k + 1) % boundary.length]);
  }
  const indices = stitched ? Uint32Array.from(topology) : topology;
  const middle = ((cells / 2) * count + cells / 2) * 3;
  const anchor = Object.freeze({ x: source[middle], y: source[middle + 1], z: source[middle + 2] });
  const origin = [anchor.x, anchor.y, anchor.z], minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
  let maxPackingErrorMeters = 0, maxBodySplitErrorMeters = 0;
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    let squaredError = 0, splitError = 0;
    for (let k = 0; k < 3; k++) {
      if (bodySplit) {
        const value = source[vertex * 3 + k], high = Math.fround(value), low = Math.fround(value - high);
        if (!Number.isFinite(high) || !Number.isFinite(low)) throw RangeError('Planet mesh body split overflow');
        bodyHigh[vertex * 3 + k] = high; bodyLow[vertex * 3 + k] = low;
        splitError += (value - (high + low)) ** 2;
      }
      const local = source[vertex * 3 + k] - origin[k]; // Subtract in f64 BEFORE f32 packing.
      const packed = Math.fround(local);
      if (!Number.isFinite(local) || !Number.isFinite(packed)) throw RangeError('Planet mesh local f32 packing overflow');
      positions[vertex * 3 + k] = packed;
      minimum[k] = Math.min(minimum[k], local, packed); maximum[k] = Math.max(maximum[k], local, packed);
      squaredError += (local - packed) ** 2;
    }
    maxPackingErrorMeters = Math.max(maxPackingErrorMeters, Math.sqrt(squaredError));
    maxBodySplitErrorMeters = Math.max(maxBodySplitErrorMeters, Math.sqrt(splitError));
  }
  if (!Number.isFinite(maxPackingErrorMeters)) throw RangeError('Planet mesh packing error overflow');
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (!(area > 0) || !Number.isFinite(area)) throw RangeError('Planet mesh degenerate packed triangle');
  }
  return Object.freeze({ cell: Object.freeze({ face, level, x, y }), generation, radius, cells, anchor,
    edgeRefinement: Object.freeze(edges),
    positions: stitched ? positions.slice(0, vertexCount * 3) : positions, indices,
    heights: stitched ? heights.slice(0, vertexCount) : heights, maxPackingErrorMeters,
    ...(bodySplit ? { bodyHigh: stitched ? bodyHigh.slice(0, vertexCount * 3) : bodyHigh,
      bodyLow: stitched ? bodyLow.slice(0, vertexCount * 3) : bodyLow, maxBodySplitErrorMeters } : {}),
    bounds: Object.freeze({ min: Object.freeze({ x: minimum[0], y: minimum[1], z: minimum[2] }),
      max: Object.freeze({ x: maximum[0], y: maximum[1], z: maximum[2] }) }) });
}
