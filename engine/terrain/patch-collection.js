(function () {
  'use strict';
  const MAX_PATCHES = 16;
  const MAX_VERTICES = 262144;
  const MAX_LOCAL_METERS = 4096;
  const AXES = ['x', 'y', 'z'];

  function finite(n, label) {
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError(`terrain collection: ${label} must be finite`);
    return n;
  }
  function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  function copy(v) { return { x: v.x, y: v.y, z: v.z }; }
  function sameVec(a, b, tolerance = 0) {
    return a && b && AXES.every(k => Number.isFinite(a[k]) && Number.isFinite(b[k]) && Math.abs(a[k] - b[k]) <= tolerance);
  }

  /** Shared, non-overlapping equal-resolution chunks on one regional ENU lattice.
   * Offsets are explicit local doubles, never reconstructed from huge world values.
   * LOD transitions and cross-regional frame seams require a different seam policy.
   */
  function create({ entries, referenceFrame, maxVertices = MAX_VERTICES }) {
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > MAX_PATCHES) throw new RangeError('terrain collection: patch count budget');
    if (!Number.isSafeInteger(maxVertices) || maxVertices < 4 || maxVertices > MAX_VERTICES) throw new RangeError('terrain collection: vertex budget');
    const f = referenceFrame;
    if (!f?.origin || !f.east || !f.up || !f.north) throw new TypeError('terrain collection: reference frame required');
    const frame = { origin: copy(f.origin), east: copy(f.east), up: copy(f.up), north: copy(f.north),
      south: { x: -f.north.x, y: -f.north.y, z: -f.north.z } };
    for (const v of [frame.origin, frame.east, frame.up, frame.north]) for (const k of AXES) finite(v[k], `frame.${k}`);
    if (Math.abs(dot(frame.east, frame.east) - 1) > 1e-10 || Math.abs(dot(frame.up, frame.up) - 1) > 1e-10
      || Math.abs(dot(frame.north, frame.north) - 1) > 1e-10 || Math.abs(dot(frame.east, frame.up)) > 1e-10
      || Math.abs(dot(frame.east, frame.north)) > 1e-10 || Math.abs(dot(frame.up, frame.north)) > 1e-10) throw new RangeError('terrain collection: invalid reference basis');
    const cross = { x: frame.east.y * frame.north.z - frame.east.z * frame.north.y,
      y: frame.east.z * frame.north.x - frame.east.x * frame.north.z,
      z: frame.east.x * frame.north.y - frame.east.y * frame.north.x };
    if (!sameVec(cross, frame.up, 1e-10)) throw new RangeError('terrain collection: mirrored reference basis');
    const first = entries[0].patch;
    const body = first?.body;
    const datum = first?.verticalDatum;
    const spacing = first?.grid?.spacing;
    if (!body || !datum || !(spacing > 0)) throw new TypeError('terrain collection: runtime patch required');
    const anchor = first.anchor;
    if (!anchor || !['lat', 'lon', 'height'].every(k => Number.isFinite(anchor[k]))) throw new TypeError('terrain collection: reference anchor required');
    const chunks = [];
    const seen = new Set();
    let vertices = 0;
    let triangles = 0;
    for (const entry of entries) {
      const p = entry.patch;
      const x = finite(entry.offsetEast, 'offsetEast');
      const z = finite(entry.offsetSouth, 'offsetSouth');
      if (!p?.mesh || typeof p.queryLocal !== 'function' || typeof p.intersectLocalRay !== 'function') throw new TypeError('terrain collection: validated runtime patch required');
      if (seen.has(p)) throw new RangeError('terrain collection: duplicate patch');
      seen.add(p);
      if (!p.anchor || !['lat', 'lon', 'height'].every(k => p.anchor[k] === anchor[k])) throw new RangeError('terrain collection: reference anchor mismatch');
      if (p.body.radius !== body.radius || p.body.geodeticModel !== body.geodeticModel || !sameVec(p.body.center, body.center)
        || p.verticalDatum.input !== datum.input || p.verticalDatum.application !== datum.application
        || p.verticalDatum.algorithm !== datum.algorithm) throw new RangeError('terrain collection: body/datum mismatch');
      if (p.grid.spacing !== spacing || !sameVec(p.frame.east, frame.east, 1e-10)
        || !sameVec(p.frame.up, frame.up, 1e-10) || !sameVec(p.frame.north, frame.north, 1e-10)) throw new RangeError('terrain collection: common lattice required');
      const expected = {};
      for (const k of AXES) expected[k] = frame.origin[k] + x * frame.east[k] + z * frame.south[k];
      const ulpBudget = Math.max(1e-7, ...AXES.map(k => Math.abs(expected[k]) * Number.EPSILON * 8));
      if (!sameVec(p.frame.origin, expected, ulpBudget)) throw new RangeError('terrain collection: frame/offset mismatch');
      const rect = { minX: x + p.grid.minX, maxX: x + p.grid.maxX,
        minZ: z + p.grid.minZ, maxZ: z + p.grid.maxZ };
      for (const n of Object.values(rect)) {
        if (!Number.isFinite(n) || Math.abs(n) > MAX_LOCAL_METERS) throw new RangeError('terrain collection: local region budget');
        if (Math.abs(n / spacing - Math.round(n / spacing)) > 1e-9) throw new RangeError('terrain collection: non-aligned lattice');
      }
      for (const old of chunks) {
        if (Math.min(old.rect.maxX, rect.maxX) > Math.max(old.rect.minX, rect.minX)
          && Math.min(old.rect.maxZ, rect.maxZ) > Math.max(old.rect.minZ, rect.minZ)) throw new RangeError('terrain collection: overlapping ownership');
      }
      const cells = p.grid.cells, count = cells + 1;
      if (!ArrayBuffer.isView(p.mesh.positions) || Object.prototype.toString.call(p.mesh.positions) !== '[object Float64Array]'
        || !ArrayBuffer.isView(p.mesh.normals) || Object.prototype.toString.call(p.mesh.normals) !== '[object Float32Array]'
        || !ArrayBuffer.isView(p.mesh.indices) || Object.prototype.toString.call(p.mesh.indices) !== '[object Uint32Array]') throw new TypeError('terrain collection: mesh array types');
      if (!Number.isSafeInteger(cells) || cells < 1 || cells > 512 || p.grid.count !== count
        || p.mesh.positions.length !== count * count * 3 || p.mesh.normals.length !== count * count * 3
        || p.mesh.indices.length !== cells * cells * 6) throw new RangeError('terrain collection: mesh topology budget');
      for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) {
        const k = (j * count + i) * 3;
        if (!Number.isFinite(p.mesh.positions[k]) || !Number.isFinite(p.mesh.positions[k + 2])
          || Math.abs(p.mesh.positions[k] - (p.grid.minX + i * spacing)) > 1e-7
          || Math.abs(p.mesh.positions[k + 2] - (p.grid.minZ + j * spacing)) > 1e-7
          || !Number.isFinite(p.mesh.positions[k + 1]) || Math.abs(p.mesh.positions[k + 1]) > MAX_LOCAL_METERS) throw new RangeError('terrain collection: non-finite or non-regular geometry');
        for (let axis = 0; axis < 3; axis++) if (!Number.isFinite(p.mesh.normals[k + axis])) throw new RangeError('terrain collection: invalid normal');
        if (Math.abs(Math.hypot(p.mesh.normals[k], p.mesh.normals[k + 1], p.mesh.normals[k + 2]) - 1) > 2e-4) throw new RangeError('terrain collection: normal must be unit length');
      }
      for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
        const n = j * count + i, k = (j * cells + i) * 6;
        const expectedIndices = [n, n + count, n + 1, n + 1, n + count, n + count + 1];
        for (let axis = 0; axis < 6; axis++) if (p.mesh.indices[k + axis] !== expectedIndices[axis]) throw new RangeError('terrain collection: corrupt triangle topology');
      }
      vertices += p.mesh.positions.length / 3;
      triangles += p.mesh.indices.length / 3;
      if (vertices > maxVertices) throw new RangeError('terrain collection: vertex budget exceeded');
      chunks.push({ patch: p, offsetEast: x, offsetSouth: z, rect });
    }
    const positions = new Float64Array(vertices * 3);
    const normals = new Float32Array(vertices * 3);
    const indices = new Uint32Array(triangles * 3);
    const nodes = new Map();
    let vertex = 0;
    let triangleIndex = 0;
    for (const chunk of chunks) {
      const p = chunk.patch;
      const localIndices = new Uint32Array(p.mesh.positions.length / 3);
      for (let i = 0; i < localIndices.length; i++) {
        const x = chunk.offsetEast + p.mesh.positions[i * 3];
        const y = p.mesh.positions[i * 3 + 1];
        const z = chunk.offsetSouth + p.mesh.positions[i * 3 + 2];
        if (!Number.isFinite(y) || Math.abs(y) > MAX_LOCAL_METERS) throw new RangeError('terrain collection: height budget');
        const key = `${Math.round(x / spacing)}:${Math.round(z / spacing)}`;
        const old = nodes.get(key);
        if (old !== undefined) {
          if (Math.abs(positions[old * 3 + 1] - y) > 1e-7) throw new RangeError('terrain collection: seam height mismatch');
          localIndices[i] = old;
        } else {
          positions.set([x, y, z], vertex * 3);
          normals.set(p.mesh.normals.subarray(i * 3, i * 3 + 3), vertex * 3);
          nodes.set(key, vertex);
          localIndices[i] = vertex++;
        }
      }
      for (const i of p.mesh.indices) indices[triangleIndex++] = localIndices[i];
    }

    function worldToLocal(point) {
      const d = {};
      for (const k of AXES) d[k] = finite(point[k], `point.${k}`) - frame.origin[k];
      return { x: dot(d, frame.east), y: dot(d, frame.up), z: dot(d, frame.south) };
    }
    function localToWorld(point) {
      const result = {};
      for (const k of AXES) result[k] = frame.origin[k] + point.x * frame.east[k]
        + point.y * frame.up[k] + point.z * frame.south[k];
      return result;
    }
    function queryLocal(x, z) {
      for (const c of chunks) {
        if (x >= c.rect.minX && x <= c.rect.maxX && z >= c.rect.minZ && z <= c.rect.maxZ) {
          const sample = c.patch.queryLocal(x - c.offsetEast, z - c.offsetSouth);
          return sample && { ...sample, patch: c.patch };
        }
      }
      return null;
    }
    function queryWorld(point) {
      const local = worldToLocal(point);
      const sample = queryLocal(local.x, local.z);
      if (!sample) return null;
      const normal = {};
      for (const k of AXES) normal[k] = sample.normal.x * frame.east[k]
        + sample.normal.y * frame.up[k] + sample.normal.z * frame.south[k];
      return { ...sample, normal, localPoint: { x: local.x, y: sample.height, z: local.z },
        point: localToWorld({ x: local.x, y: sample.height, z: local.z }) };
    }
    function intersectRay(origin, direction, tMin, tMax) {
      const localOrigin = worldToLocal(origin);
      const localDirection = { x: dot(direction, frame.east), y: dot(direction, frame.up), z: dot(direction, frame.south) };
      return intersectLocalRay(localOrigin, localDirection, tMin, tMax);
    }
    function intersectLocalRay(localOrigin, localDirection, tMin, tMax) {
      let best = null;
      for (const c of chunks) {
        const hit = c.patch.intersectLocalRay({ x: localOrigin.x - c.offsetEast,
          y: localOrigin.y, z: localOrigin.z - c.offsetSouth }, localDirection, tMin, best ? best.t : tMax);
        if (hit && (!best || hit.t < best.t)) {
          const localPoint = { x: hit.localPoint.x + c.offsetEast, y: hit.localPoint.y, z: hit.localPoint.z + c.offsetSouth };
          best = { ...hit, point: localToWorld(localPoint), localPoint, patchLocalPoint: hit.localPoint, patch: c.patch };
        }
      }
      return best;
    }
    return { version: 1, kind: 'regional-terrain-collection', patches: chunks.map(c => c.patch),
      entries: chunks.map(c => ({ patch: c.patch, offsetEast: c.offsetEast, offsetSouth: c.offsetSouth })),
      body, anchor: { ...anchor }, verticalDatum: { ...datum }, frame, transform: frame,
      mesh: { positions: positions.slice(0, vertex * 3), normals: normals.slice(0, vertex * 3), indices,
        vertexCount: vertex, triangleCount: triangles },
      queryWorld, queryLocal, worldToLocal, localToWorld, intersectRay, intersectLocalRay };
  }
  const api = { create, MAX_PATCHES, MAX_VERTICES, MAX_LOCAL_METERS };
  if (typeof window !== 'undefined') window.EngineTerrainPatchCollection = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
