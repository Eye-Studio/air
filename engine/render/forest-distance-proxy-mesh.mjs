/** QA-only DRAWABLE forest distance LOD meshes.
 * Builds rigid-contract meshes from authored forest trees:
 *   near-canonical — exact source triangles (never dropped)
 *   middle-coarse  — 4-sided tapered prism from authored rings
 *   far-hull       — conservative AABB box triangles (NOT a voxel grid)
 * Selector labels `voxel`/`impostor` stay classification-only; drawable far
 * geometry is always `far-hull`. Pieces are prebuilt once; assemble only
 * concatenates frozen chunks (no per-frame full mesh rebuild). */

export const FOREST_DISTANCE_PROXY_REPR = Object.freeze({
  NEAR_CANONICAL: 'near-canonical',
  MIDDLE_COARSE: 'middle-coarse',
  FAR_HULL: 'far-hull',
});

const REPR = FOREST_DISTANCE_PROXY_REPR;
const MAX_TREES = 4096;
const MAX_TRIS = 500000;

function finite3(v) {
  return (Array.isArray(v) || ArrayBuffer.isView(v))
    && v.length === 3 && [...v].every(Number.isFinite);
}

function requireRigidSource(mesh) {
  const count = mesh?.positions?.length / 3;
  if (!Number.isSafeInteger(count) || count < 3
    || mesh.normals?.length !== count * 3
    || mesh.uvs?.length !== count * 2
    || !mesh.indices?.length || mesh.indices.length % 3 !== 0)
    throw RangeError('Incomplete rigid forest source mesh');
  if ((mesh.materials?.length ?? 1) !== 1
    || mesh.groups?.some(g => g.materialIndex !== 0))
    throw RangeError('Rigid draw requires one material group');
  return count;
}

function treeId(tree, index) {
  const id = Number.isInteger(tree?.id) ? tree.id : index;
  if (!Number.isInteger(id) || id < 0) throw RangeError('Non-negative tree id required');
  return id;
}

function validateTreeRange(tree, indexLength) {
  const { indexStart, indexCount } = tree;
  if (!Number.isInteger(indexStart) || indexStart < 0
    || !Number.isInteger(indexCount) || indexCount <= 0 || indexCount % 3 !== 0
    || indexStart + indexCount > indexLength)
    throw RangeError('Tree indexStart/indexCount must address whole source triangles');
  return { indexStart, indexCount };
}

function indexBounds(mesh, indexStart, indexCount) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = indexStart; i < indexStart + indexCount; i++) {
    const vi = mesh.indices[i];
    if (!Number.isInteger(vi) || vi < 0 || vi >= mesh.positions.length / 3)
      throw RangeError('Invalid source index in tree range');
    const o = vi * 3;
    for (let k = 0; k < 3; k++) {
      const v = mesh.positions[o + k];
      if (!Number.isFinite(v)) throw RangeError('Nonfinite source position');
      min[k] = Math.min(min[k], v);
      max[k] = Math.max(max[k], v);
    }
  }
  return { min, max };
}

function freezePiece(positions, normals, uvs, indices, meta) {
  if (positions.length < 9 || positions.length % 3 !== 0
    || normals.length !== positions.length
    || uvs.length !== (positions.length / 3) * 2
    || indices.length < 3 || indices.length % 3 !== 0)
    throw RangeError('Proxy piece failed rigid vertex/index contract');
  const vcount = positions.length / 3;
  for (const idx of indices) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= vcount)
      throw RangeError('Proxy piece index out of range');
  }
  for (let i = 0; i < vcount; i++) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    if (!(Math.hypot(nx, ny, nz) > 0)) throw RangeError('Zero proxy normal');
  }
  if (![...positions, ...normals, ...uvs].every(Number.isFinite))
    throw RangeError('Nonfinite proxy vertex attribute');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vcount; i++) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i * 3 + k];
      min[k] = Math.min(min[k], v);
      max[k] = Math.max(max[k], v);
    }
  }
  return Object.freeze({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
    triangleCount: indices.length / 3,
    bounds: Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) }),
    ...meta,
  });
}

function barkUv(u, v) {
  return [(256 + 2.5 + u * 123) / 1024, v / 4];
}

/** Exact canonical triangles for one authored tree index range. */
export function buildNearCanonicalPiece(mesh, tree, index = 0) {
  requireRigidSource(mesh);
  const id = treeId(tree, index);
  const { indexStart, indexCount } = validateTreeRange(tree, mesh.indices.length);
  const remap = new Map();
  const positions = [], normals = [], uvs = [], indices = [];
  for (let i = indexStart; i < indexStart + indexCount; i++) {
    const src = mesh.indices[i];
    if (!Number.isInteger(src) || src < 0 || src >= mesh.positions.length / 3)
      throw RangeError('Invalid source index in near range');
    let dst = remap.get(src);
    if (dst === undefined) {
      dst = positions.length / 3;
      remap.set(src, dst);
      const po = src * 3, uo = src * 2;
      positions.push(mesh.positions[po], mesh.positions[po + 1], mesh.positions[po + 2]);
      normals.push(mesh.normals[po], mesh.normals[po + 1], mesh.normals[po + 2]);
      uvs.push(mesh.uvs[uo], mesh.uvs[uo + 1]);
    }
    indices.push(dst);
  }
  return freezePiece(positions, normals, uvs, indices, {
    id,
    representation: REPR.NEAR_CANONICAL,
    sourceIndexStart: indexStart,
    sourceIndexCount: indexCount,
  });
}

function ringMeshCenter(tree, ring) {
  if (!ring || !finite3(ring.center) || !Number.isFinite(ring.radius) || ring.radius <= 0)
    throw RangeError('Authored ring center/radius required for middle-coarse');
  return [
    tree.east + ring.center[0],
    (tree.groundHeight ?? 0) + ring.center[1],
    -tree.north + ring.center[2],
  ];
}

/** Coarse 4-sided tapered prism from authored rings; still a triangle mesh. */
export function buildMiddleCoarsePiece(tree, index = 0, { sides = 4 } = {}) {
  if (!Number.isInteger(sides) || sides < 3 || sides > 8) throw RangeError('middle sides 3..8');
  const id = treeId(tree, index);
  const { east, north, height, radius, groundHeight = 0, rings } = tree;
  if (![east, north, height, radius, groundHeight].every(Number.isFinite)
    || height <= 0 || radius <= 0)
    throw RangeError('Authored tree east/north/height/radius required for middle-coarse');
  const samples = Array.isArray(rings) && rings.length >= 2
    ? [rings[0], rings[Math.min(rings.length - 1, Math.floor(rings.length / 2))], rings[rings.length - 1]]
    : [
      { center: [0, 0, 0], radius },
      { center: [0, height * 0.48, 0], radius: radius * 0.5 },
      { center: [0, height, 0], radius: radius * 0.18 },
    ];
  const positions = [], normals = [], uvs = [], indices = [];
  const ringsVerts = samples.map((ring, ri) => {
    const c = ringMeshCenter({ east, north, groundHeight }, ring);
    const verts = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const p = [
        c[0] + ring.radius * Math.cos(a),
        c[1],
        c[2] + ring.radius * Math.sin(a),
      ];
      const n = [Math.cos(a), 0.05, Math.sin(a)];
      const len = Math.hypot(...n) || 1;
      const idx = positions.length / 3;
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0] / len, n[1] / len, n[2] / len);
      uvs.push(...barkUv(i / sides, c[1]));
      verts.push(idx);
    }
    void ri;
    return verts;
  });
  for (let r = 0; r < ringsVerts.length - 1; r++) {
    const bottom = ringsVerts[r], top = ringsVerts[r + 1];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      indices.push(bottom[i], top[i], bottom[j], bottom[j], top[i], top[j]);
    }
  }
  // Caps keep the proxy opaque; no intentional invisibility.
  const addCap = (ringVerts, ring, outwardY) => {
    const c = ringMeshCenter({ east, north, groundHeight }, ring);
    const center = positions.length / 3;
    positions.push(c[0], c[1], c[2]);
    normals.push(0, outwardY, 0);
    uvs.push(...barkUv(0.5, c[1]));
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (outwardY < 0) indices.push(center, ringVerts[j], ringVerts[i]);
      else indices.push(center, ringVerts[i], ringVerts[j]);
    }
  };
  addCap(ringsVerts[0], samples[0], -1);
  addCap(ringsVerts[ringsVerts.length - 1], samples[samples.length - 1], 1);
  return freezePiece(positions, normals, uvs, indices, {
    id,
    representation: REPR.MIDDLE_COARSE,
  });
}

function emitAabbHull(min, max, meta) {
  if (!finite3(min) || !finite3(max) || min.some((v, i) => v > max[i]))
    throw RangeError('Ordered far-hull AABB required');
  // Tiny pad avoids z-fight; still a box mesh, never a voxel volume.
  const pad = 0.01;
  const lo = min.map(v => v - pad);
  const hi = max.map(v => v + pad);
  const corners = [
    [lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], lo[1], hi[2]], [lo[0], lo[1], hi[2]],
    [lo[0], hi[1], lo[2]], [hi[0], hi[1], lo[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]],
  ];
  const faces = [
    { idx: [0, 1, 2, 3], n: [0, -1, 0] },
    { idx: [4, 7, 6, 5], n: [0, 1, 0] },
    { idx: [0, 4, 5, 1], n: [0, 0, -1] },
    { idx: [3, 2, 6, 7], n: [0, 0, 1] },
    { idx: [0, 3, 7, 4], n: [-1, 0, 0] },
    { idx: [1, 5, 6, 2], n: [1, 0, 0] },
  ];
  const positions = [], normals = [], uvs = [], indices = [];
  for (const face of faces) {
    const base = positions.length / 3;
    for (let i = 0; i < 4; i++) {
      const p = corners[face.idx[i]];
      positions.push(p[0], p[1], p[2]);
      normals.push(face.n[0], face.n[1], face.n[2]);
      uvs.push(...barkUv(i < 2 ? 0 : 1, p[1]));
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return freezePiece(positions, normals, uvs, indices, {
    representation: REPR.FAR_HULL,
    ...meta,
  });
}

/** Conservative triangle AABB hull from actual source vertices. Not a voxel. */
export function buildFarHullPiece(mesh, tree, index = 0) {
  requireRigidSource(mesh);
  const id = treeId(tree, index);
  const { indexStart, indexCount } = validateTreeRange(tree, mesh.indices.length);
  const bounds = indexBounds(mesh, indexStart, indexCount);
  return emitAabbHull(bounds.min, bounds.max, { id, memberIds: Object.freeze([id]) });
}

function unionBounds(list) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of list) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], b.min[k]);
      max[k] = Math.max(max[k], b.max[k]);
    }
  }
  return { min, max };
}

function cloneMaterial(mesh) {
  const src = mesh.materials?.[0] ?? {
    name: 'forest-palette', color: [1, 1, 1], roughness: 0.9, reflectivity: 0,
  };
  return Object.freeze([{
    name: src.name ?? 'forest-palette',
    color: Object.freeze([...(src.color ?? [1, 1, 1])]),
    roughness: src.roughness ?? 0.9,
    reflectivity: src.reflectivity ?? 0,
    ...(src.textureURL ? { textureURL: src.textureURL } : {}),
  }]);
}

function concatPieces(pieces, name, materials) {
  if (!pieces.length) return null;
  const positions = [], normals = [], uvs = [], indices = [];
  let base = 0;
  for (const piece of pieces) {
    positions.push(...piece.positions);
    normals.push(...piece.normals);
    uvs.push(...piece.uvs);
    for (const idx of piece.indices) indices.push(idx + base);
    base += piece.positions.length / 3;
  }
  if (indices.length / 3 > MAX_TRIS) throw RangeError('Proxy mesh triangle budget exceeded');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  }
  return Object.freeze({
    name,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    groups: Object.freeze([{ start: 0, count: indices.length, materialIndex: 0 }]),
    materials,
    bounds: Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) }),
    frontFace: 'ccw',
    triangleCount: indices.length / 3,
  });
}

/**
 * Prebuild per-tree near/middle/far pieces once. `assemble(selection)` only
 * concatenates the pieces named by a distance-LOD selection.
 */
export function createForestDistanceProxyMeshBuilder({ mesh, trees } = {}) {
  requireRigidSource(mesh);
  if (!Array.isArray(trees) || trees.length < 1 || trees.length > MAX_TREES)
    throw RangeError('Forest proxy builder requires 1..4096 trees');
  const materials = cloneMaterial(mesh);
  const units = new Map();
  let sourceTreeTriangles = 0;
  for (let i = 0; i < trees.length; i++) {
    const tree = trees[i];
    const id = treeId(tree, i);
    if (units.has(id)) throw RangeError(`Duplicate tree id ${id}`);
    const { indexStart, indexCount } = validateTreeRange(tree, mesh.indices.length);
    for (let j = indexStart; j < indexStart + indexCount; j++) {
      const vi = mesh.indices[j];
      if (!Number.isInteger(vi) || vi < 0 || vi >= mesh.positions.length / 3)
        throw RangeError('Invalid source index while prebuilding proxy pieces');
    }
    const sourceBounds = indexBounds(mesh, indexStart, indexCount);
    const near = buildNearCanonicalPiece(mesh, tree, i);
    const middle = buildMiddleCoarsePiece(tree, i);
    const far = emitAabbHull(sourceBounds.min, sourceBounds.max, {
      id, memberIds: Object.freeze([id]),
    });
    sourceTreeTriangles += indexCount / 3;
    units.set(id, Object.freeze({
      id, tree, indexStart, indexCount, sourceBounds, near, middle, far,
      sourceTriangles: indexCount / 3,
    }));
  }

  function assemble(selection) {
    if (!selection || typeof selection !== 'object')
      throw TypeError('Distance LOD selection required');
    const nearSel = selection.near ?? [];
    const proxySel = selection.proxy ?? [];
    const farGroups = selection.farGroups ?? [];
    if (![nearSel, proxySel, farGroups].every(Array.isArray))
      throw TypeError('Selection near/proxy/farGroups arrays required');

    const covered = new Set();
    const nearPieces = [];
    const middlePieces = [];
    const farPieces = [];

    for (const rec of nearSel) {
      const unit = units.get(rec.id);
      if (!unit) throw RangeError(`Unknown near tree id ${rec.id}`);
      if (covered.has(rec.id)) throw RangeError(`Tree ${rec.id} covered twice`);
      covered.add(rec.id);
      nearPieces.push(unit.near);
    }
    for (const rec of proxySel) {
      const unit = units.get(rec.id);
      if (!unit) throw RangeError(`Unknown proxy tree id ${rec.id}`);
      if (covered.has(rec.id)) throw RangeError(`Tree ${rec.id} covered twice`);
      covered.add(rec.id);
      middlePieces.push(unit.middle);
    }
    for (const group of farGroups) {
      const memberIds = group.memberIds ?? group.members?.map(m => m.id);
      if (!Array.isArray(memberIds) || !memberIds.length)
        throw RangeError('Far group requires memberIds');
      const boundsList = [];
      for (const id of memberIds) {
        const unit = units.get(id);
        if (!unit) throw RangeError(`Unknown far tree id ${id}`);
        if (covered.has(id)) throw RangeError(`Tree ${id} covered twice`);
        covered.add(id);
        boundsList.push(unit.sourceBounds);
      }
      const bounds = unionBounds(boundsList);
      // Drawable representation is always far-hull. Do not rename this a voxel.
      farPieces.push(emitAabbHull(bounds.min, bounds.max, {
        key: group.key ?? null,
        classificationKind: group.kind ?? null,
        memberIds: Object.freeze(memberIds.slice()),
      }));
    }

    const missing = [...units.keys()].filter(id => !covered.has(id));
    if (missing.length)
      throw RangeError(`Selection omits trees ${missing.slice(0, 8).join(',')}; refusing invisible gaps`);

    const nearMesh = concatPieces(nearPieces, 'forest-lod-near', materials);
    const middleMesh = concatPieces(middlePieces, 'forest-lod-middle', materials);
    const farMesh = concatPieces(farPieces, 'forest-lod-far-hull', materials);
    const all = [...nearPieces, ...middlePieces, ...farPieces];
    const combined = concatPieces(all, 'forest-lod-combined', materials);

    const nearTris = nearPieces.reduce((n, p) => n + p.triangleCount, 0);
    const middleTris = middlePieces.reduce((n, p) => n + p.triangleCount, 0);
    const farTris = farPieces.reduce((n, p) => n + p.triangleCount, 0);
    const selectedSourceTris = [...covered].reduce((n, id) => n + units.get(id).sourceTriangles, 0);

    return Object.freeze({
      representations: Object.freeze({
        near: REPR.NEAR_CANONICAL,
        middle: REPR.MIDDLE_COARSE,
        far: REPR.FAR_HULL,
      }),
      nearMesh,
      middleMesh,
      farMesh,
      combinedMesh: combined,
      ranges: Object.freeze({
        near: Object.freeze({
          indexStart: 0,
          indexCount: nearTris * 3,
          triangleCount: nearTris,
        }),
        middle: Object.freeze({
          indexStart: nearTris * 3,
          indexCount: middleTris * 3,
          triangleCount: middleTris,
        }),
        far: Object.freeze({
          indexStart: (nearTris + middleTris) * 3,
          indexCount: farTris * 3,
          triangleCount: farTris,
        }),
      }),
      coverage: Object.freeze({
        nearIds: Object.freeze(nearSel.map(r => r.id)),
        proxyIds: Object.freeze(proxySel.map(r => r.id)),
        farIds: Object.freeze([...covered].filter(id => !nearSel.some(r => r.id === id)
          && !proxySel.some(r => r.id === id))),
        coveredCount: covered.size,
        totalTrees: units.size,
        missingIds: Object.freeze([]),
      }),
      stats: Object.freeze({
        sourceTreeTriangles,
        selectedSourceTriangles: selectedSourceTris,
        nearTriangles: nearTris,
        middleTriangles: middleTris,
        farTriangles: farTris,
        candidateTriangles: nearTris + middleTris + farTris,
        triangleCostRatio: selectedSourceTris > 0
          ? (nearTris + middleTris + farTris) / selectedSourceTris
          : 0,
      }),
    });
  }

  /** Full-fidelity trees-only control mesh (excludes grass range). Cached pieces. */
  function canonicalTreeMesh() {
    const pieces = [...units.values()].map(u => u.near);
    return concatPieces(pieces, 'forest-canonical-trees', materials);
  }

  return Object.freeze({
    units,
    materials,
    sourceTreeTriangles,
    assemble,
    canonicalTreeMesh,
  });
}

/** Structural + index validity checks for a built rigid proxy mesh. */
export function assertForestDistanceProxyMeshContract(mesh, { packRigidVertices } = {}) {
  requireRigidSource(mesh);
  const count = mesh.positions.length / 3;
  for (const idx of mesh.indices) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= count)
      throw RangeError('Invalid proxy mesh index');
  }
  if (mesh.indices.length % 3 !== 0) throw RangeError('Proxy indices must form triangles');
  if (typeof packRigidVertices === 'function') packRigidVertices(mesh);
  return Object.freeze({
    vertexCount: count,
    triangleCount: mesh.indices.length / 3,
    materialCount: mesh.materials.length,
  });
}
