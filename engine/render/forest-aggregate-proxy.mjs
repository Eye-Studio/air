/** OFF-by-default farthest forest aggregate proxies (hierarchical LOD stage).
 * Spatial chunk prisms from authored coverage/height — not opaque full AABB.
 * Empty cells keep terrain holes; vertical boxes give a multi-view silhouette.
 * Stores geometry plus a conservative metre error; missing/budget miss fail closed.
 * Eager voxel atlas residency elsewhere is unchanged — no memory-savings claim. */

export const FOREST_AGGREGATE_PROXY_VERSION = 'forest-aggregate-proxy-v1';
export const FOREST_AGGREGATE_MAX_CHUNKS = 4096;
export const FOREST_AGGREGATE_MAX_TRIANGLES = 12288;
export const FOREST_AGGREGATE_DEFAULT_CHUNK_METERS = 16;

function freezeBounds(min, max) {
  return Object.freeze({ min: Object.freeze(min.slice()), max: Object.freeze(max.slice()) });
}

function pushBox(positions, normals, uvs, indices, min, max) {
  const corners = [
    [min[0], min[1], min[2]], [max[0], min[1], min[2]], [max[0], max[1], min[2]], [min[0], max[1], min[2]],
    [min[0], min[1], max[2]], [max[0], min[1], max[2]], [max[0], max[1], max[2]], [min[0], max[1], max[2]],
  ];
  const faces = [
    { n: [0, 0, -1], idx: [0, 1, 2, 0, 2, 3] },
    { n: [0, 0, 1], idx: [4, 6, 5, 4, 7, 6] },
    { n: [-1, 0, 0], idx: [0, 3, 7, 0, 7, 4] },
    { n: [1, 0, 0], idx: [1, 5, 6, 1, 6, 2] },
    { n: [0, -1, 0], idx: [0, 4, 5, 0, 5, 1] },
    { n: [0, 1, 0], idx: [3, 2, 6, 3, 6, 7] },
  ];
  for (const face of faces) {
    const unique = [...new Set(face.idx)];
    const remap = new Map();
    for (const cornerIndex of unique) {
      remap.set(cornerIndex, positions.length / 3);
      const c = corners[cornerIndex];
      positions.push(c[0], c[1], c[2]);
      normals.push(face.n[0], face.n[1], face.n[2]);
      uvs.push(c[0] - min[0], c[1] - min[1]);
    }
    for (let i = 0; i < face.idx.length; i += 3)
      indices.push(remap.get(face.idx[i]), remap.get(face.idx[i + 1]), remap.get(face.idx[i + 2]));
  }
}

/**
 * Deterministic aggregate proxy for one spatial forest cluster.
 * Occupies only authored-coverage chunks (east/north); vertical extent from
 * groundHeight..groundHeight+height. Empty chunks are omitted (terrain holes).
 */
export function buildForestAggregateProxy({
  trees, treeIndices, chunkMeters = FOREST_AGGREGATE_DEFAULT_CHUNK_METERS,
  maxChunks = FOREST_AGGREGATE_MAX_CHUNKS, maxTriangles = FOREST_AGGREGATE_MAX_TRIANGLES,
} = {}) {
  if (!Array.isArray(trees) || !Array.isArray(treeIndices) || treeIndices.length < 1)
    return Object.freeze({ ok: false, reason: 'empty-cluster' });
  if (!Number.isFinite(chunkMeters) || !(chunkMeters > 0)
    || !Number.isSafeInteger(maxChunks) || maxChunks < 1 || maxChunks > FOREST_AGGREGATE_MAX_CHUNKS
    || !Number.isSafeInteger(maxTriangles) || maxTriangles < 1 || maxTriangles > FOREST_AGGREGATE_MAX_TRIANGLES)
    return Object.freeze({ ok: false, reason: 'budget-args' });

  /** @type {Map<string, {min:number[], max:number[], error:number}>} */
  const chunks = new Map();
  let maxAuthoredError = 0;

  for (const treeIndex of treeIndices) {
    if (!Number.isSafeInteger(treeIndex) || treeIndex < 0 || treeIndex >= trees.length)
      return Object.freeze({ ok: false, reason: 'tree-index' });
    const tree = trees[treeIndex];
    if (![tree?.east, tree?.north, tree?.height, tree?.radius, tree?.groundHeight].every(Number.isFinite)
      || !(tree.height > 0) || !(tree.radius > 0))
      return Object.freeze({ ok: false, reason: 'authored-coverage' });
    const simplifiedError = tree.simplified?.errorCertified === true
      && Number.isFinite(tree.simplified.errorBoundMeters) && tree.simplified.errorBoundMeters >= 0
      ? tree.simplified.errorBoundMeters
      : tree.radius;
    maxAuthoredError = Math.max(maxAuthoredError, simplifiedError);
    // Local mesh frame is east / up / south (−north), matching forest-scene authorship.
    const x = tree.east, z = -tree.north, y0 = tree.groundHeight, y1 = tree.groundHeight + tree.height;
    const r = tree.radius;
    const cx = Math.floor(x / chunkMeters), cz = Math.floor(z / chunkMeters);
    const key = `${cx},${cz}`;
    const coverMin = [x - r, y0, z - r], coverMax = [x + r, y1, z + r];
    const prior = chunks.get(key);
    if (!prior) {
      chunks.set(key, { min: coverMin, max: coverMax, error: simplifiedError });
    } else {
      for (let a = 0; a < 3; a++) {
        prior.min[a] = Math.min(prior.min[a], coverMin[a]);
        prior.max[a] = Math.max(prior.max[a], coverMax[a]);
      }
      prior.error = Math.max(prior.error, simplifiedError);
    }
  }

  if (chunks.size === 0) return Object.freeze({ ok: false, reason: 'empty-coverage' });
  if (chunks.size > maxChunks) return Object.freeze({ ok: false, reason: 'budget-chunks' });

  const positions = [], normals = [], uvs = [], indices = [];
  let errorBoundMeters = Math.max(maxAuthoredError, chunkMeters * Math.sqrt(3));
  for (const chunk of [...chunks.entries()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(e => e[1])) {
    if (chunk.min.some((v, i) => !(v < chunk.max[i]))) continue;
    if (indices.length / 3 + 12 > maxTriangles)
      return Object.freeze({ ok: false, reason: 'budget-triangles' });
    pushBox(positions, normals, uvs, indices, chunk.min, chunk.max);
    const halfDiag = .5 * Math.hypot(
      chunk.max[0] - chunk.min[0], chunk.max[1] - chunk.min[1], chunk.max[2] - chunk.min[2]);
    errorBoundMeters = Math.max(errorBoundMeters, halfDiag, chunk.error);
  }
  if (indices.length === 0) return Object.freeze({ ok: false, reason: 'empty-surface' });

  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], positions[i + a]);
    max[a] = Math.max(max[a], positions[i + a]);
  }

  return Object.freeze({
    ok: true,
    version: FOREST_AGGREGATE_PROXY_VERSION,
    chunkMeters,
    chunkCount: chunks.size,
    errorBoundMeters,
    errorCertified: true,
    bounds: freezeBounds(min, max),
    mesh: Object.freeze({
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
    }),
  });
}

/**
 * Build fail-closed aggregate proxies for every hierarchy node into a shared atlas.
 * Uncertified / over-budget nodes are never selectable (fall back to finer tiers).
 */
export function buildForestAggregateProxyAtlas(hierarchy, {
  trees, chunkMeters = FOREST_AGGREGATE_DEFAULT_CHUNK_METERS,
  maxChunks = FOREST_AGGREGATE_MAX_CHUNKS, maxTriangles = FOREST_AGGREGATE_MAX_TRIANGLES,
  maxAtlasTriangles = FOREST_AGGREGATE_MAX_TRIANGLES * 4,
  materials = null, frontFace = 'ccw',
} = {}) {
  if (!hierarchy?.root || hierarchy.version !== 'forest-hierarchical-lod-v1')
    throw TypeError('forest-hierarchical-lod-v1 hierarchy required');
  if (!Array.isArray(trees) || trees.length !== hierarchy.treeCount)
    throw RangeError('Aggregate proxy trees must match hierarchy treeCount');
  if (!Number.isSafeInteger(maxAtlasTriangles) || maxAtlasTriangles < 1)
    throw RangeError('Finite aggregate atlas triangle budget required');

  const positions = [], normals = [], uvs = [], indices = [];
  const byNodeId = new Map();
  let atlasTriangles = 0, certifiedNodes = 0, rejectedNodes = 0;

  function visit(node) {
    const proxy = buildForestAggregateProxy({
      trees, treeIndices: [...node.treeIndices], chunkMeters, maxChunks, maxTriangles,
    });
    if (proxy.ok) {
      const triCount = proxy.mesh.indices.length / 3;
      if (atlasTriangles + triCount > maxAtlasTriangles) {
        byNodeId.set(node.id, Object.freeze({
          errorCertified: false, reason: 'atlas-budget', errorBoundMeters: null, ranges: null,
        }));
        rejectedNodes++;
      } else {
        const vertexBase = positions.length / 3;
        const firstIndex = indices.length;
        for (let i = 0; i < proxy.mesh.positions.length; i++) positions.push(proxy.mesh.positions[i]);
        for (let i = 0; i < proxy.mesh.normals.length; i++) normals.push(proxy.mesh.normals[i]);
        for (let i = 0; i < proxy.mesh.uvs.length; i++) uvs.push(proxy.mesh.uvs[i]);
        for (const index of proxy.mesh.indices) indices.push(index + vertexBase);
        atlasTriangles += triCount;
        certifiedNodes++;
        byNodeId.set(node.id, Object.freeze({
          errorCertified: true,
          reason: 'authored-coverage',
          errorBoundMeters: proxy.errorBoundMeters,
          chunkMeters: proxy.chunkMeters,
          chunkCount: proxy.chunkCount,
          bounds: proxy.bounds,
          ranges: Object.freeze([Object.freeze({ firstIndex, indexCount: proxy.mesh.indices.length })]),
        }));
      }
    } else {
      byNodeId.set(node.id, Object.freeze({
        errorCertified: false, reason: proxy.reason, errorBoundMeters: null, ranges: null,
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
      name: 'forest-aggregate-proxies',
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
      groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
      materials: materials
        ? materials.map(m => ({ ...m }))
        : [{ name: 'forest-aggregate', color: [1, 1, 1], roughness: .9, reflectivity: 0 }],
      bounds: freezeBounds(min, max),
      frontFace,
    });
  }

  return Object.freeze({
    version: FOREST_AGGREGATE_PROXY_VERSION,
    byNodeId,
    atlas,
    stats: Object.freeze({
      certifiedNodes,
      rejectedNodes,
      atlasTriangles,
      atlasBytes: atlas
        ? atlas.positions.byteLength + atlas.normals.byteLength + atlas.uvs.byteLength + atlas.indices.byteLength
        : 0,
      memoryClaim: 'none-eager-voxel-residency-unchanged',
    }),
  });
}
