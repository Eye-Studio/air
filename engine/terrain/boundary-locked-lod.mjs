import { createRegularGridLods } from './regular-grid-lod.mjs';

/** Complete indexed render meshes. Neighbours must share the same finest edge
 * lattice/heights/frame. Not a GPU packet, collision mesh or radial DEM bound. */
export function createBoundaryLockedGridLods(options) {
  let regular = createRegularGridLods(options);
  const baseLevels = regular.levels, halfExtent = regular.halfExtent;
  const sourceGrid = regular.copyLevel('stride-1');
  const source = sourceGrid.heights, cells = sourceGrid.cells, spacing = sourceGrid.spacing, count = cells + 1;
  const coordinateGuard = 128 * Number.EPSILON * (cells * spacing + 1);
  const bounds = Object.freeze({ center: regular.bounds.center, radius: regular.bounds.radius + coordinateGuard });
  regular = null; // Only one owned finest-height payload remains resident.
  let magnitude = 0;
  for (const h of source) magnitude = Math.max(magnitude, Math.abs(h));
  const arithmeticGuard = 128 * Number.EPSILON * (magnitude + 1);
  const levels = [];

  for (const base of baseLevels) {
    const s = base.stride, n = base.cells;
    let boundaryRange = 0;
    if (s > 1) for (let z = 0; z < cells; z += s) for (let x = 0; x < cells; x += s) {
      if (x > 0 && z > 0 && x + s < cells && z + s < cells) continue;
      const at = z * count + x, a = source[at], b = source[at + s], c = source[at + s * count];
      let minimum = Infinity, maximum = -Infinity;
      for (let j = 0; j <= s; j++) for (let i = 0; i <= s; i++) {
        // Subtract one affine plane over the entire cell. Residual intervals
        // bound both fine triangles and the fan by barycentric convexity.
        const plane = a + (b - a) * (i / s) + (c - a) * (j / s);
        const residual = source[(z + j) * count + x + i] - plane;
        minimum = Math.min(minimum, residual); maximum = Math.max(maximum, residual);
      }
      boundaryRange = Math.max(boundaryRange, maximum - minimum);
    }
    const interior = Math.max(0, n - 2) ** 2, boundary = n * n - interior;
    const triangleCount = s === 1 ? base.triangleCount : 2 * interior + 4 * boundary + 4 * n * (s - 1);
    const errorMeters = s === 1 ? 0 : Math.max(levels.at(-1).errorMeters,
      Math.max(base.errorMeters, boundaryRange + arithmeticGuard) + coordinateGuard);
    levels.push(Object.freeze({ id: base.id, stride: s, cells: n, triangleCount, errorMeters,
      maximumBoundaryResidualRange: boundaryRange }));
  }

  function copyMesh(id) {
    const level = levels.find(level => level.id === id);
    if (!level) throw RangeError('Boundary locked LOD: level ID');
    const maximumVertices = Math.min(source.length, 3 * level.triangleCount);
    const lookup = new Int32Array(source.length).fill(-1);
    const positions = new Float64Array(3 * maximumVertices), sourceVertexIds = new Uint32Array(maximumVertices);
    const indices = new Uint32Array(3 * level.triangleCount);
    let vertices = 0, used = 0;
    function vertex(x, z) {
      const original = z * count + x;
      if (lookup[original] >= 0) return lookup[original];
      if (vertices >= maximumVertices) throw Error('Boundary locked LOD: vertex budget');
      const id = vertices++;
      lookup[original] = id; sourceVertexIds[id] = original;
      positions[id * 3] = x * spacing - halfExtent;
      positions[id * 3 + 1] = source[original];
      positions[id * 3 + 2] = z * spacing - halfExtent;
      return id;
    }
    function triangle(a, b, c) {
      if (used + 3 > indices.length) throw Error('Boundary locked LOD: index budget');
      indices[used++] = a; indices[used++] = b; indices[used++] = c;
    }
    const s = level.stride;
    for (let z = 0; z < cells; z += s) for (let x = 0; x < cells; x += s) {
      if (s === 1 || x > 0 && z > 0 && x + s < cells && z + s < cells) {
        const a = vertex(x, z), b = vertex(x + s, z), c = vertex(x, z + s), d = vertex(x + s, z + s);
        triangle(a, c, b); triangle(b, c, d);
      } else {
        // One polygon per outer-ring cell, clockwise in XZ for +Y winding.
        // Inner shared edges retain only coarse corners, outer edges every point.
        const polygon = [];
        for (let t = 0; t < s; t += x === 0 ? 1 : s) polygon.push(vertex(x, z + t));
        for (let t = 0; t < s; t += z + s === cells ? 1 : s) polygon.push(vertex(x + t, z + s));
        for (let t = 0; t < s; t += x + s === cells ? 1 : s) polygon.push(vertex(x + s, z + s - t));
        for (let t = 0; t < s; t += z === 0 ? 1 : s) polygon.push(vertex(x + s - t, z));
        const center = vertex(x + s / 2, z + s / 2);
        for (let i = 0; i < polygon.length; i++) triangle(center, polygon[i], polygon[(i + 1) % polygon.length]);
      }
    }
    if (used !== indices.length) throw Error('Boundary locked LOD: incomplete topology');
    return { ...level, positions: positions.slice(0, vertices * 3), indices,
      sourceVertexIds: sourceVertexIds.slice(0, vertices), vertexCount: vertices,
      bounds, topology: 'outer-boundary-locked-acb-bcd-fan' };
  }

  return Object.freeze({ levels: Object.freeze(levels), bounds, halfExtent,
    certificate: 'owned-boundary-locked-planar-grid-position-error', copyMesh });
}
