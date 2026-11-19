/** Bounded deterministic forest voxel bricks via triangle–cell SAT.
 * Triangle AABB enumerates candidates only; cell acceptance uses SAT with
 * conservative outward arithmetic and an explicit work cap. Coarse tree-AABB
 * flood fill and per-tree box proxies are rejected. Default consumers stay OFF. */

export const FOREST_VOXEL_BRICK_VERSION = 'forest-voxel-brick-tri-sat-v1';
export const FOREST_VOXEL_OCCUPANCY = 'triangle-sat';
export const FOREST_VOXEL_MAX_CELLS = 4096;
export const FOREST_VOXEL_MAX_TRIANGLES = 12288;
export const FOREST_VOXEL_MAX_AXIS = 32;
/** Hard cap on (triangle, candidate-cell) SAT tests per brick. */
export const FOREST_VOXEL_MAX_WORK = 1 << 20;

const shared = a => Object.prototype.toString.call(a?.buffer) === '[object SharedArrayBuffer]';
const bits = new DataView(new ArrayBuffer(8));
function nextUp(value) {
  if (value === Infinity) return value;
  if (value === 0) return Number.MIN_VALUE;
  bits.setFloat64(0, value, true);
  const key = bits.getBigUint64(0, true);
  bits.setBigUint64(0, value > 0 ? key + 1n : key - 1n, true);
  return bits.getFloat64(0, true);
}

function freezeBounds(min, max) {
  return Object.freeze({ min: Object.freeze(min.slice()), max: Object.freeze(max.slice()) });
}

function treeMeshBounds(tree, positions, indices) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const end = tree.indexStart + tree.indexCount;
  for (let i = tree.indexStart; i < end; i++) {
    const base = indices[i] * 3;
    for (let a = 0; a < 3; a++) {
      const v = positions[base + a];
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite) || min.some((v, i) => v > max[i]))
    return null;
  return { min, max };
}

function unionBounds(a, b) {
  return {
    min: a.min.map((v, i) => Math.min(v, b.min[i])),
    max: a.max.map((v, i) => Math.max(v, b.max[i])),
  };
}

/** Fixed cell pitch: decline oversized nodes instead of doubling into a coarser slab. */
function chooseResolution(bounds, cellSizeMeters, maxCells, maxAxis) {
  const extent = bounds.max.map((v, i) => Math.max(v - bounds.min[i], cellSizeMeters));
  const cell = cellSizeMeters;
  const res = extent.map(e => Math.max(1, Math.ceil(e / cell)));
  if (res[0] * res[1] * res[2] > maxCells || res.some(r => r > maxAxis)) return null;
  const origin = bounds.min.slice();
  return { cell, res, origin, bounds: freezeBounds(origin, origin.map((o, i) => o + res[i] * cell)) };
}

/**
 * Conservative triangle vs AABB SAT (Akenine-Möller). Box half-sizes are expanded
 * by one ulp of their magnitude so touching contacts are not lost to F64 roundoff.
 * Returns false for non-finite or degenerate (near-zero area) triangles.
 */
function triangleIntersectsAabb(v0, v1, v2, boxMin, boxMax) {
  const hx = .5 * (boxMax[0] - boxMin[0]), hy = .5 * (boxMax[1] - boxMin[1]), hz = .5 * (boxMax[2] - boxMin[2]);
  if (![hx, hy, hz].every(h => Number.isFinite(h) && h >= 0)) return false;
  const cx = .5 * (boxMin[0] + boxMax[0]), cy = .5 * (boxMin[1] + boxMax[1]), cz = .5 * (boxMin[2] + boxMax[2]);
  const ex = nextUp(hx), ey = nextUp(hy), ez = nextUp(hz);
  const ax = v0[0] - cx, ay = v0[1] - cy, az = v0[2] - cz;
  const bx = v1[0] - cx, by = v1[1] - cy, bz = v1[2] - cz;
  const dx = v2[0] - cx, dy = v2[1] - cy, dz = v2[2] - cz;
  if (![ax, ay, az, bx, by, bz, dx, dy, dz].every(Number.isFinite)) return false;

  const f0x = bx - ax, f0y = by - ay, f0z = bz - az;
  const f1x = dx - bx, f1y = dy - by, f1z = dz - bz;
  const f2x = ax - dx, f2y = ay - dy, f2z = az - dz;

  const overlaps = (p0, p1, p2, r) => {
    const mn = Math.min(p0, p1, p2), mx = Math.max(p0, p1, p2);
    // Fail closed only when a clear gap remains after outward ulp expansion.
    return !(nextUp(mx) < -r || nextUp(r) < mn);
  };

  // 9 edge × axis axes
  let p0, p1, p2, r;
  p0 = f0z * ay - f0y * az; p1 = f0z * by - f0y * bz; p2 = f0z * dy - f0y * dz;
  r = Math.abs(f0z) * ey + Math.abs(f0y) * ez;
  if (!overlaps(p0, p1, p2, r)) return false;
  p0 = -f0z * ax + f0x * az; p1 = -f0z * bx + f0x * bz; p2 = -f0z * dx + f0x * dz;
  r = Math.abs(f0z) * ex + Math.abs(f0x) * ez;
  if (!overlaps(p0, p1, p2, r)) return false;
  p0 = f0y * ax - f0x * ay; p1 = f0y * bx - f0x * by; p2 = f0y * dx - f0x * dy;
  r = Math.abs(f0y) * ex + Math.abs(f0x) * ey;
  if (!overlaps(p0, p1, p2, r)) return false;

  p0 = f1z * ay - f1y * az; p1 = f1z * by - f1y * bz; p2 = f1z * dy - f1y * dz;
  r = Math.abs(f1z) * ey + Math.abs(f1y) * ez;
  if (!overlaps(p0, p1, p2, r)) return false;
  p0 = -f1z * ax + f1x * az; p1 = -f1z * bx + f1x * bz; p2 = -f1z * dx + f1x * dz;
  r = Math.abs(f1z) * ex + Math.abs(f1x) * ez;
  if (!overlaps(p0, p1, p2, r)) return false;
  p0 = f1y * ax - f1x * ay; p1 = f1y * bx - f1x * by; p2 = f1y * dx - f1x * dy;
  r = Math.abs(f1y) * ex + Math.abs(f1x) * ey;
  if (!overlaps(p0, p1, p2, r)) return false;

  p0 = f2z * ay - f2y * az; p1 = f2z * by - f2y * bz; p2 = f2z * dy - f2y * dz;
  r = Math.abs(f2z) * ey + Math.abs(f2y) * ez;
  if (!overlaps(p0, p1, p2, r)) return false;
  p0 = -f2z * ax + f2x * az; p1 = -f2z * bx + f2x * bz; p2 = -f2z * dx + f2x * dz;
  r = Math.abs(f2z) * ex + Math.abs(f2x) * ez;
  if (!overlaps(p0, p1, p2, r)) return false;
  p0 = f2y * ax - f2x * ay; p1 = f2y * bx - f2x * by; p2 = f2y * dx - f2x * dy;
  r = Math.abs(f2y) * ex + Math.abs(f2x) * ey;
  if (!overlaps(p0, p1, p2, r)) return false;

  // AABB face normals
  if (!overlaps(ax, bx, dx, ex)) return false;
  if (!overlaps(ay, by, dy, ey)) return false;
  if (!overlaps(az, bz, dz, ez)) return false;

  // Triangle normal; reject near-degenerate faces (no SAT proof).
  const nx = f0y * f1z - f0z * f1y, ny = f0z * f1x - f0x * f1z, nz = f0x * f1y - f0y * f1x;
  const n2 = nx * nx + ny * ny + nz * nz;
  if (!(n2 > 0) || !Number.isFinite(n2)) return false;
  const vn = ax * nx + ay * ny + az * nz;
  r = Math.abs(nx) * ex + Math.abs(ny) * ey + Math.abs(nz) * ez;
  return !(nextUp(vn) < -r || nextUp(r) < vn);
}

/**
 * Justify cell-diagonal metre error only under SAT occupancy:
 * each occupied cell intersects a source triangle, so every point of the cube
 * (including F32-quantized exterior corners) is at most the space diagonal
 * cell*√3 from some triangle point. Required direction: space diagonal of the
 * axis-aligned cell (±cell on each axis). Add one ulp of the diagonal plus one
 * ulp of the largest |corner| magnitude for F32 store of origin+(i+c)*cell.
 * Without that SAT premise the bound is unpublished (fail closed).
 */
function certifySatCellDiagonalError(cell, cornerMagnitude) {
  if (!(Number.isFinite(cell) && cell > 0 && Number.isFinite(cornerMagnitude)))
    return { errorCertified: false, errorBoundMeters: null, errorBoundMethod: null };
  const diagonal = cell * Math.sqrt(3);
  const f32Corner = Math.fround(cornerMagnitude);
  const storePad = Math.max(
    nextUp(Math.abs(diagonal)) - Math.abs(diagonal),
    Math.abs(nextUp(Math.abs(cornerMagnitude)) - Math.abs(cornerMagnitude)),
    Math.abs(cornerMagnitude - f32Corner),
    Number.EPSILON * Math.max(1, Math.abs(cornerMagnitude)),
  );
  const bound = nextUp(diagonal + storePad);
  if (!Number.isFinite(bound) || !(bound >= diagonal))
    return { errorCertified: false, errorBoundMeters: null, errorBoundMethod: null };
  return {
    errorCertified: true,
    errorBoundMeters: bound,
    errorBoundMethod: 'sat-cell-diagonal+f32',
  };
}

const FACE_DIRS = Object.freeze([
  Object.freeze({ axis: 0, sign: -1, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] }),
  Object.freeze({ axis: 0, sign: 1, corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] }),
  Object.freeze({ axis: 1, sign: -1, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] }),
  Object.freeze({ axis: 1, sign: 1, corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] }),
  Object.freeze({ axis: 2, sign: -1, corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] }),
  Object.freeze({ axis: 2, sign: 1, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] }),
]);

/**
 * Deterministic occupancy brick for one spatial forest cluster.
 * Enumerates cells via each triangle AABB, accepts only SAT hits, emits exterior
 * faces with outward winding and nondegenerate UVs. Fail-closed on budgets.
 */
export function buildForestVoxelBrick({
  trees, mesh, treeIndices, cellSizeMeters = 2,
  maxCells = FOREST_VOXEL_MAX_CELLS, maxTriangles = FOREST_VOXEL_MAX_TRIANGLES,
  maxAxis = FOREST_VOXEL_MAX_AXIS, maxWork = FOREST_VOXEL_MAX_WORK,
} = {}) {
  if (!Array.isArray(trees) || !Array.isArray(treeIndices) || treeIndices.length < 1)
    return Object.freeze({ ok: false, reason: 'empty-cluster' });
  if (!(mesh?.positions instanceof Float32Array) || shared(mesh.positions) || mesh.positions.length % 3
    || !(mesh?.indices instanceof Uint32Array) || shared(mesh.indices) || mesh.indices.length % 3)
    return Object.freeze({ ok: false, reason: 'mesh' });
  if (!Number.isFinite(cellSizeMeters) || !(cellSizeMeters > 0)
    || !Number.isSafeInteger(maxCells) || maxCells < 1 || maxCells > FOREST_VOXEL_MAX_CELLS
    || !Number.isSafeInteger(maxTriangles) || maxTriangles < 1 || maxTriangles > FOREST_VOXEL_MAX_TRIANGLES
    || !Number.isSafeInteger(maxAxis) || maxAxis < 1 || maxAxis > FOREST_VOXEL_MAX_AXIS
    || !Number.isSafeInteger(maxWork) || maxWork < 1 || maxWork > FOREST_VOXEL_MAX_WORK)
    return Object.freeze({ ok: false, reason: 'budget-args' });

  let clusterBounds = null;
  const treesResolved = [];
  for (const treeIndex of treeIndices) {
    if (!Number.isSafeInteger(treeIndex) || treeIndex < 0 || treeIndex >= trees.length)
      return Object.freeze({ ok: false, reason: 'tree-index' });
    const tree = trees[treeIndex];
    if (!Number.isSafeInteger(tree?.indexStart) || !Number.isSafeInteger(tree?.indexCount)
      || tree.indexStart < 0 || tree.indexCount <= 0 || tree.indexCount % 3)
      return Object.freeze({ ok: false, reason: 'tree-range' });
    const bounds = treeMeshBounds(tree, mesh.positions, mesh.indices);
    if (!bounds) return Object.freeze({ ok: false, reason: 'nonfinite-bounds' });
    treesResolved.push(tree);
    clusterBounds = clusterBounds ? unionBounds(clusterBounds, bounds) : { min: bounds.min.slice(), max: bounds.max.slice() };
  }
  if (!clusterBounds) return Object.freeze({ ok: false, reason: 'empty-bounds' });
  // Authored trunks can be planar on one axis in tiny fixtures; pad zero-thickness
  // axes so the occupancy grid stays nonempty and deterministic.
  for (let a = 0; a < 3; a++) {
    if (clusterBounds.min[a] < clusterBounds.max[a]) continue;
    const mid = .5 * (clusterBounds.min[a] + clusterBounds.max[a]);
    const pad = .5 * cellSizeMeters;
    clusterBounds.min[a] = mid - pad;
    clusterBounds.max[a] = mid + pad;
  }
  if (clusterBounds.min.some((v, i) => !(v < clusterBounds.max[i])))
    return Object.freeze({ ok: false, reason: 'empty-bounds' });

  const grid = chooseResolution(clusterBounds, cellSizeMeters, maxCells, maxAxis);
  if (!grid) return Object.freeze({ ok: false, reason: 'budget-cells' });
  const { cell, res, origin } = grid;
  const occupied = new Uint8Array(res[0] * res[1] * res[2]);
  const indexOf = (x, y, z) => x + res[0] * (y + res[1] * z);
  const positionsF32 = mesh.positions;
  const indicesU32 = mesh.indices;
  let work = 0;

  for (const tree of treesResolved) {
    const end = tree.indexStart + tree.indexCount;
    for (let i = tree.indexStart; i < end; i += 3) {
      const i0 = indicesU32[i] * 3, i1 = indicesU32[i + 1] * 3, i2 = indicesU32[i + 2] * 3;
      const v0 = [positionsF32[i0], positionsF32[i0 + 1], positionsF32[i0 + 2]];
      const v1 = [positionsF32[i1], positionsF32[i1 + 1], positionsF32[i1 + 2]];
      const v2 = [positionsF32[i2], positionsF32[i2 + 1], positionsF32[i2 + 2]];
      if (![...v0, ...v1, ...v2].every(Number.isFinite))
        return Object.freeze({ ok: false, reason: 'nonfinite-triangle' });
      const tMin = [
        Math.min(v0[0], v1[0], v2[0]),
        Math.min(v0[1], v1[1], v2[1]),
        Math.min(v0[2], v1[2], v2[2]),
      ];
      const tMax = [
        Math.max(v0[0], v1[0], v2[0]),
        Math.max(v0[1], v1[1], v2[1]),
        Math.max(v0[2], v1[2], v2[2]),
      ];
      // Enumeration only — never treat AABB overlap as occupancy proof.
      const i0c = tMin.map((v, a) => Math.max(0, Math.floor((v - origin[a]) / cell)));
      const i1c = tMax.map((v, a) => Math.min(res[a] - 1, Math.floor((v - origin[a]) / cell)));
      if (i0c.some((v, a) => v > i1c[a])) continue;
      for (let z = i0c[2]; z <= i1c[2]; z++) {
        for (let y = i0c[1]; y <= i1c[1]; y++) {
          for (let x = i0c[0]; x <= i1c[0]; x++) {
            work++;
            if (work > maxWork) return Object.freeze({ ok: false, reason: 'budget-work' });
            if (occupied[indexOf(x, y, z)]) continue;
            const bMin = [origin[0] + x * cell, origin[1] + y * cell, origin[2] + z * cell];
            const bMax = [bMin[0] + cell, bMin[1] + cell, bMin[2] + cell];
            if (triangleIntersectsAabb(v0, v1, v2, bMin, bMax)) occupied[indexOf(x, y, z)] = 1;
          }
        }
      }
    }
  }

  let occupiedCount = 0;
  for (const bit of occupied) occupiedCount += bit;
  if (occupiedCount === 0) return Object.freeze({ ok: false, reason: 'empty-occupancy' });

  const positions = [], normals = [], uvs = [], indices = [];
  const occupiedAt = (x, y, z) => (
    x < 0 || y < 0 || z < 0 || x >= res[0] || y >= res[1] || z >= res[2]
      ? 0
      : occupied[indexOf(x, y, z)]
  );

  let cornerMag = 0;
  for (let z = 0; z < res[2]; z++) for (let y = 0; y < res[1]; y++) for (let x = 0; x < res[0]; x++) {
    if (!occupied[indexOf(x, y, z)]) continue;
    for (const face of FACE_DIRS) {
      const n = [0, 0, 0]; n[face.axis] = face.sign;
      const nx = x + (face.axis === 0 ? face.sign : 0);
      const ny = y + (face.axis === 1 ? face.sign : 0);
      const nz = z + (face.axis === 2 ? face.sign : 0);
      if (occupiedAt(nx, ny, nz)) continue; // neighboring occupied face removal
      if (indices.length / 3 + 2 > maxTriangles)
        return Object.freeze({ ok: false, reason: 'budget-triangles' });
      const base = positions.length / 3;
      const uAxis = (face.axis + 1) % 3;
      const vAxis = (face.axis + 2) % 3;
      for (const corner of face.corners) {
        const px = origin[0] + (x + corner[0]) * cell;
        const py = origin[1] + (y + corner[1]) * cell;
        const pz = origin[2] + (z + corner[2]) * cell;
        positions.push(px, py, pz);
        cornerMag = Math.max(cornerMag, Math.abs(px), Math.abs(py), Math.abs(pz));
        normals.push(n[0], n[1], n[2]);
        // Nondegenerate UV: the two axes spanning the face (never a constant V on ±Y).
        uvs.push(corner[uAxis], corner[vAxis]);
      }
      // Corner order is outward for every FACE_DIRS entry; uniform CCW winding.
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  if (indices.length === 0) return Object.freeze({ ok: false, reason: 'empty-surface' });
  const certified = certifySatCellDiagonalError(cell, cornerMag);
  if (!certified.errorCertified)
    return Object.freeze({ ok: false, reason: 'uncertified-error' });

  return Object.freeze({
    ok: true,
    version: FOREST_VOXEL_BRICK_VERSION,
    occupancy: FOREST_VOXEL_OCCUPANCY,
    bounds: grid.bounds,
    cellSizeMeters: cell,
    resolution: Object.freeze(res.slice()),
    occupiedCount,
    exteriorFaces: indices.length / 6,
    work,
    errorBoundMeters: certified.errorBoundMeters,
    errorBoundMethod: certified.errorBoundMethod,
    errorCertified: true,
    mesh: Object.freeze({
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
    }),
  });
}

/**
 * Build fail-closed voxel bricks for every hierarchy node into a shared atlas.
 * Returns Map<nodeId, brickRecord>; uncertified nodes are never selectable.
 */
export function buildForestVoxelBrickAtlas(hierarchy, {
  trees, mesh, cellSizeMeters = 2,
  maxCells = FOREST_VOXEL_MAX_CELLS, maxTriangles = FOREST_VOXEL_MAX_TRIANGLES,
  maxAxis = FOREST_VOXEL_MAX_AXIS, maxWork = FOREST_VOXEL_MAX_WORK,
  maxAtlasTriangles = FOREST_VOXEL_MAX_TRIANGLES * 4,
} = {}) {
  if (!hierarchy?.root || hierarchy.version !== 'forest-hierarchical-lod-v1')
    throw TypeError('forest-hierarchical-lod-v1 hierarchy required');
  if (!Array.isArray(trees) || trees.length !== hierarchy.treeCount)
    throw RangeError('Voxel brick trees must match hierarchy treeCount');
  if (!Number.isSafeInteger(maxAtlasTriangles) || maxAtlasTriangles < 1)
    throw RangeError('Finite voxel atlas triangle budget required');

  const positions = [], normals = [], uvs = [], indices = [];
  const byNodeId = new Map();
  let atlasTriangles = 0;
  let certifiedNodes = 0;
  let rejectedNodes = 0;

  function visit(node) {
    const brick = buildForestVoxelBrick({
      trees, mesh, treeIndices: [...node.treeIndices], cellSizeMeters, maxCells, maxTriangles, maxAxis, maxWork,
    });
    if (brick.ok) {
      const triCount = brick.mesh.indices.length / 3;
      if (atlasTriangles + triCount > maxAtlasTriangles) {
        byNodeId.set(node.id, Object.freeze({
          errorCertified: false, reason: 'atlas-budget', occupancy: null,
          errorBoundMeters: null, errorBoundMethod: null, ranges: null,
        }));
        rejectedNodes++;
      } else {
        const vertexBase = positions.length / 3;
        const firstIndex = indices.length;
        for (let i = 0; i < brick.mesh.positions.length; i++) positions.push(brick.mesh.positions[i]);
        for (let i = 0; i < brick.mesh.normals.length; i++) normals.push(brick.mesh.normals[i]);
        for (let i = 0; i < brick.mesh.uvs.length; i++) uvs.push(brick.mesh.uvs[i]);
        for (const index of brick.mesh.indices) indices.push(index + vertexBase);
        atlasTriangles += triCount;
        certifiedNodes++;
        byNodeId.set(node.id, Object.freeze({
          errorCertified: true,
          reason: FOREST_VOXEL_OCCUPANCY,
          occupancy: FOREST_VOXEL_OCCUPANCY,
          errorBoundMeters: brick.errorBoundMeters,
          errorBoundMethod: brick.errorBoundMethod,
          cellSizeMeters: brick.cellSizeMeters,
          occupiedCount: brick.occupiedCount,
          exteriorFaces: brick.exteriorFaces,
          bounds: brick.bounds,
          ranges: Object.freeze([Object.freeze({ firstIndex, indexCount: brick.mesh.indices.length })]),
        }));
      }
    } else {
      byNodeId.set(node.id, Object.freeze({
        errorCertified: false, reason: brick.reason, occupancy: null,
        errorBoundMeters: null, errorBoundMethod: null, ranges: null,
      }));
      rejectedNodes++;
    }
    node.children?.forEach(visit);
  }

  visit(hierarchy.root);

  let atlas = null;
  if (indices.length) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], positions[i + a]);
      max[a] = Math.max(max[a], positions[i + a]);
    }
    atlas = Object.freeze({
      name: 'forest-voxel-bricks',
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
      groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
      materials: mesh.materials
        ? mesh.materials.map(m => ({ ...m }))
        : [{ name: 'forest-voxel', color: [1, 1, 1], roughness: .9, reflectivity: 0 }],
      bounds: freezeBounds(min, max),
      frontFace: mesh.frontFace ?? 'ccw',
    });
  }

  return Object.freeze({
    version: FOREST_VOXEL_BRICK_VERSION,
    occupancy: FOREST_VOXEL_OCCUPANCY,
    byNodeId,
    atlas,
    stats: Object.freeze({ certifiedNodes, rejectedNodes, atlasTriangles }),
  });
}
