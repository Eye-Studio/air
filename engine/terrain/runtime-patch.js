(function () {
  /**
   * Shared CPU consumer of cooked local terrain patches (manifest + mesh binary)
   * and authored local-meter regular triangle heightfields (createAuthored).
   * Pure data: no fetch, DOM, GPU, Jolt, or Earth singleton. Browser / Node vm.
   *
   * Local axes: x=east, y=up, z=south (right-handed). World maps subtract f64
   * frame origin first, then rotate. Height/ray queries use the triangle mesh.
   */
  const MAX_CELLS = 512;
  const MAX_VERTICES = (MAX_CELLS + 1) * (MAX_CELLS + 1);
  const MAX_LOCAL_METERS = 4096;
  const MERCATOR_MAX_LAT = 85.05112878;
  const ORTHONORMAL_ABS = 1e-6;
  const UNIT_ABS = 1e-5;
  const GRID_XZ_ABS = 1e-9;
  const DIR_UNIT_ABS = 1e-6;
  const RAY_AABB_PAD = 1e-6;
  const TRI_EPS = 1e-9;
  const PARALLEL_DET = 1e-18;
  /** Honest provenance for caller-supplied local heightfields (not Terrarium/GPS). */
  const AUTHORED_VERTICAL_DATUM = Object.freeze({
    input: 'authored-local-meters',
    application: 'authored-local-heightfield',
  });

  function finiteNumber(value, label) {
    const n = value;
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} must be a finite f64 number`);
    }
    return n;
  }

  function vec3(src, label) {
    if (!src || typeof src !== 'object') {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} must be an xyz object`);
    }
    return {
      x: finiteNumber(src.x, `${label}.x`),
      y: finiteNumber(src.y, `${label}.y`),
      z: finiteNumber(src.z, `${label}.z`),
    };
  }

  function copyVec3(v) {
    return { x: v.x, y: v.y, z: v.z };
  }

  function dot3(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function cross3(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function hypot3(v) {
    return Math.hypot(v.x, v.y, v.z);
  }

  function normalize3(v, label) {
    const len = hypot3(v);
    if (!(len > 0) || !Number.isFinite(len)) {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} is not normalizable`);
    }
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  function nearUnit(v, label) {
    const len = hypot3(v);
    if (!Number.isFinite(len) || Math.abs(len - 1) > UNIT_ABS) {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} must be unit length`);
    }
  }

  function nearZero(n, label) {
    if (!Number.isFinite(n) || Math.abs(n) > ORTHONORMAL_ABS) {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} is not orthonormal`);
    }
  }

  function nearVec(a, b, label) {
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > UNIT_ABS) {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label}`);
    }
  }

  function requireHeightGrid(opts) {
    const hg = (opts && opts.heightGrid)
      || (typeof window !== 'undefined' ? window.EngineTerrainHeightGrid : null);
    if (!hg || typeof hg.decodeMeshBinary !== 'function') {
      throw new Error('EngineTerrainRuntimePatch: EngineTerrainHeightGrid.decodeMeshBinary required');
    }
    return hg;
  }

  function validateVersion(manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new RangeError('EngineTerrainRuntimePatch: manifest object required');
    }
    if (manifest.version !== 1) {
      throw new RangeError('EngineTerrainRuntimePatch: unsupported patch version');
    }
  }

  function validateAxes(axes) {
    if (!axes || axes.x !== 'east' || axes.y !== 'up' || axes.z !== 'south') {
      throw new RangeError('EngineTerrainRuntimePatch: axes must be east/up/south');
    }
  }

  function validateDatum(datum) {
    if (!datum || typeof datum !== 'object') {
      throw new RangeError('EngineTerrainRuntimePatch: verticalDatum required');
    }
    const input = datum.input, application = datum.application;
    if (input !== 'terrarium-orthometric-mixed' && input !== 'egm2008-orthometric') {
      throw new RangeError('EngineTerrainRuntimePatch: unexpected vertical datum input');
    }
    if (application !== 'authored-sphere-radial-offset') {
      throw new RangeError('EngineTerrainRuntimePatch: unexpected vertical datum application');
    }
    const snapshot = { input, application };
    for (const key of ['inputNote', 'applicationNote', 'algorithm']) {
      if (datum[key] != null) snapshot[key] = String(datum[key]);
    }
    return Object.freeze(snapshot);
  }

  function validateBody(body) {
    const center = vec3(body && body.center, 'body.center');
    const radius = finiteNumber(body && body.radius, 'body.radius');
    if (!(radius > 0)) throw new RangeError('EngineTerrainRuntimePatch: body.radius must be positive');
    const model = body.geodeticModel || 'sphere';
    if (model !== 'sphere') {
      throw new Error('EngineTerrainRuntimePatch: refusing non-sphere geodeticModel');
    }
    return { center, radius, geodeticModel: 'sphere' };
  }

  function normalizeLongitude(lon) {
    const n = finiteNumber(lon, 'anchor.lon');
    return ((n % 360 + 540) % 360) - 180;
  }

  function validateAnchor(anchor, datum) {
    const lat = finiteNumber(anchor && anchor.lat, 'anchor.lat');
    const lon = finiteNumber(anchor && anchor.lon, 'anchor.lon');
    const height = finiteNumber(anchor && anchor.height, 'anchor.height');
    if (Math.abs(lat) > 90) throw new RangeError('EngineTerrainRuntimePatch: latitude out of range');
    const allowPoles = datum && datum.input === 'egm2008-orthometric';
    if (!allowPoles && Math.abs(lat) > MERCATOR_MAX_LAT) {
      throw new RangeError('EngineTerrainRuntimePatch: latitude exceeds Web Mercator (no polar extrapolation)');
    }
    if (Math.abs(lon) > 180) throw new RangeError('EngineTerrainRuntimePatch: longitude out of range');
    return { lat, lon, height };
  }

  /** Authored anchors allow poles; longitude is wrapped, never Mercator-rejected. */
  function validateAuthoredAnchor(anchor) {
    const lat = finiteNumber(anchor && anchor.lat, 'anchor.lat');
    const height = finiteNumber(anchor && anchor.height, 'anchor.height');
    if (Math.abs(lat) > 90) throw new RangeError('EngineTerrainRuntimePatch: latitude out of range');
    const lon = normalizeLongitude(anchor && anchor.lon);
    return { lat, lon, height };
  }

  function validateAuthoredGrid(grid) {
    if (!grid) throw new RangeError('EngineTerrainRuntimePatch: grid required');
    const sized = integerCells(grid.halfExtent, grid.spacing);
    const cells = finiteNumber(grid.cells, 'grid.cells');
    if (cells !== sized.cells) throw new RangeError('EngineTerrainRuntimePatch: grid.cells mismatch');
    const count = cells + 1;
    const vertexCount = count * count;
    const triangleCount = cells * cells * 2;
    if (vertexCount > MAX_VERTICES) throw new RangeError('EngineTerrainRuntimePatch: vertex budget exceeded');
    return {
      halfExtent: sized.halfExtent,
      spacing: sized.spacing,
      cells,
      count,
      minX: -sized.halfExtent,
      minZ: -sized.halfExtent,
      maxX: sized.halfExtent,
      maxZ: sized.halfExtent,
      vertexCount,
      triangleCount,
    };
  }

  function validateFrame(frame) {
    if (!frame) throw new RangeError('EngineTerrainRuntimePatch: frame required');
    const origin = vec3(frame.origin, 'frame.origin');
    const east = vec3(frame.east, 'frame.east');
    const north = vec3(frame.north, 'frame.north');
    const up = vec3(frame.up, 'frame.up');
    nearUnit(east, 'frame.east');
    nearUnit(north, 'frame.north');
    nearUnit(up, 'frame.up');
    nearZero(dot3(east, north), 'east·north');
    nearZero(dot3(east, up), 'east·up');
    nearZero(dot3(north, up), 'north·up');
    const eastCrossNorth = cross3(east, north);
    nearVec(eastCrossNorth, up, 'frame is not right-handed ENU (east×north≠up)');
    const south = { x: -north.x, y: -north.y, z: -north.z };
    const eastCrossUp = cross3(east, up);
    nearVec(eastCrossUp, south, 'frame is not right-handed east/up/south (east×up≠south)');
    return { origin, east, north, up, south };
  }

  function integerCells(halfExtent, spacing) {
    const he = finiteNumber(halfExtent, 'grid.halfExtent');
    const sp = finiteNumber(spacing, 'grid.spacing');
    if (!(he > 0) || he > MAX_LOCAL_METERS) {
      throw new RangeError(`EngineTerrainRuntimePatch: halfExtent must be in (0, ${MAX_LOCAL_METERS}]`);
    }
    if (!(sp > 0) || sp > he) {
      throw new RangeError('EngineTerrainRuntimePatch: spacing must be in (0, halfExtent]');
    }
    const raw = (2 * he) / sp;
    const cells = Math.round(raw);
    if (Math.abs(raw - cells) > 1e-9 || !Number.isInteger(cells) || cells < 1) {
      throw new RangeError('EngineTerrainRuntimePatch: grid cell count is inconsistent');
    }
    if (cells > MAX_CELLS) {
      throw new RangeError(`EngineTerrainRuntimePatch: huge grid (${cells} cells exceeds ${MAX_CELLS})`);
    }
    return { halfExtent: he, spacing: sp, cells };
  }

  function validateGrid(grid, meshMeta) {
    if (!grid) throw new RangeError('EngineTerrainRuntimePatch: grid required');
    const sized = integerCells(grid.halfExtent, grid.spacing);
    const cells = finiteNumber(grid.cells, 'grid.cells');
    if (cells !== sized.cells) throw new RangeError('EngineTerrainRuntimePatch: grid.cells mismatch');
    const count = finiteNumber(grid.count, 'grid.count');
    if (count !== cells + 1) throw new RangeError('EngineTerrainRuntimePatch: grid.count must be cells+1');
    const vertexCount = finiteNumber(meshMeta && meshMeta.vertexCount, 'mesh.vertexCount');
    const triangleCount = finiteNumber(meshMeta && meshMeta.triangleCount, 'mesh.triangleCount');
    if (vertexCount !== count * count) throw new RangeError('EngineTerrainRuntimePatch: vertexCount mismatch');
    if (triangleCount !== cells * cells * 2) throw new RangeError('EngineTerrainRuntimePatch: triangleCount mismatch');
    if (vertexCount > MAX_VERTICES) throw new RangeError('EngineTerrainRuntimePatch: vertex budget exceeded');
    return {
      halfExtent: sized.halfExtent,
      spacing: sized.spacing,
      cells,
      count,
      minX: -sized.halfExtent,
      minZ: -sized.halfExtent,
      maxX: sized.halfExtent,
      maxZ: sized.halfExtent,
      vertexCount,
      triangleCount,
    };
  }

  function meshLayoutFromManifest(mesh) {
    if (!mesh) throw new RangeError('EngineTerrainRuntimePatch: mesh layout required');
    return {
      endian: mesh.endian,
      positions: mesh.positions,
      normals: mesh.normals,
      indices: mesh.indices,
    };
  }

  function triangleNormal(ax, ay, az, bx, by, bz, cx, cy, cz) {
    return {
      x: (by - ay) * (cz - az) - (bz - az) * (cy - ay),
      y: (bz - az) * (cx - ax) - (bx - ax) * (cz - az),
      z: (bx - ax) * (cy - ay) - (by - ay) * (cx - ax),
    };
  }

  function interpolateCell(h00, h10, h01, h11, fu, fv) {
    if (fu + fv <= 1) {
      const w10 = fu;
      const w01 = fv;
      const w00 = 1 - w10 - w01;
      return w00 * h00 + w10 * h10 + w01 * h01;
    }
    const w10 = 1 - fv;
    const w01 = 1 - fu;
    const w11 = fu + fv - 1;
    return w10 * h10 + w11 * h11 + w01 * h01;
  }

  function validateDecodedMesh(decoded, grid, bounds) {
    const { positions, normals, indices } = decoded;
    if (!(positions instanceof Float64Array) || !(normals instanceof Float32Array)
      || !(indices instanceof Uint32Array)) {
      throw new RangeError('EngineTerrainRuntimePatch: decoded mesh typed arrays required');
    }
    const computed = validateMeshGeometry(positions, indices, grid, bounds);
    validateMeshNormals(normals, grid.vertexCount);
    return computed;
  }

  function validateMeshNormals(normals, vCount) {
    if (!(normals instanceof Float32Array) || normals.length !== vCount * 3) {
      throw new RangeError('EngineTerrainRuntimePatch: mesh section counts inconsistent with grid');
    }
    for (let v = 0; v < vCount; v++) {
      const nx = normals[v * 3];
      const ny = normals[v * 3 + 1];
      const nz = normals[v * 3 + 2];
      if (![nx, ny, nz].every(Number.isFinite)) {
        throw new RangeError('EngineTerrainRuntimePatch: non-finite mesh normal');
      }
      const nlen = Math.hypot(nx, ny, nz);
      if (!(nlen > 0) || !Number.isFinite(nlen)) {
        throw new RangeError('EngineTerrainRuntimePatch: degenerate mesh normal');
      }
    }
  }

  /**
   * Shared geometry checks for cooked decode and authored typed arrays:
   * finite f64 positions on the regular X/Z grid, index range, exact cell
   * topology/winding, and bounds matching positions.
   */
  function validateMeshGeometry(positions, indices, grid, bounds) {
    if (!(positions instanceof Float64Array) || !(indices instanceof Uint32Array)) {
      throw new RangeError('EngineTerrainRuntimePatch: mesh typed arrays required');
    }
    const vCount = grid.vertexCount;
    const tCount = grid.triangleCount;
    if (positions.length !== vCount * 3 || indices.length !== tCount * 3) {
      throw new RangeError('EngineTerrainRuntimePatch: mesh section counts inconsistent with grid');
    }
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let v = 0; v < vCount; v++) {
      const x = positions[v * 3];
      const y = positions[v * 3 + 1];
      const z = positions[v * 3 + 2];
      if (![x, y, z].every(Number.isFinite)) {
        throw new RangeError('EngineTerrainRuntimePatch: non-finite mesh position (NaN/Inf rejected)');
      }
      if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > MAX_LOCAL_METERS) {
        throw new RangeError('EngineTerrainRuntimePatch: position out of local meter range');
      }
      const i = v % grid.count;
      const j = (v / grid.count) | 0;
      const gx = grid.minX + i * grid.spacing;
      const gz = grid.minZ + j * grid.spacing;
      if (Math.abs(x - gx) > GRID_XZ_ABS || Math.abs(z - gz) > GRID_XZ_ABS) {
        throw new RangeError('EngineTerrainRuntimePatch: mesh X/Z is not the regular local grid');
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k];
      if (!Number.isInteger(idx) || idx < 0 || idx >= vCount) {
        throw new RangeError('EngineTerrainRuntimePatch: index out of range');
      }
    }
    // Grid queries and DDA assume this exact upward cell triangulation.
    for (let j = 0; j < grid.cells; j++) {
      for (let i = 0; i < grid.cells; i++) {
        const a = j * grid.count + i;
        const b = a + 1;
        const c = a + grid.count;
        const d = c + 1;
        const expected = [a, c, b, b, c, d];
        const offset = (j * grid.cells + i) * 6;
        for (let k = 0; k < 6; k++) {
          if (indices[offset + k] !== expected[k]) {
            throw new RangeError('EngineTerrainRuntimePatch: inconsistent cell topology or winding');
          }
        }
      }
    }
    if (!bounds || !bounds.min || !bounds.max) {
      throw new RangeError('EngineTerrainRuntimePatch: mesh bounds required');
    }
    const bmin = vec3(bounds.min, 'bounds.min');
    const bmax = vec3(bounds.max, 'bounds.max');
    const boundTol = 1e-6;
    if (Math.abs(bmin.x - minX) > boundTol || Math.abs(bmin.y - minY) > boundTol
      || Math.abs(bmin.z - minZ) > boundTol || Math.abs(bmax.x - maxX) > boundTol
      || Math.abs(bmax.y - maxY) > boundTol || Math.abs(bmax.z - maxZ) > boundTol) {
      throw new RangeError('EngineTerrainRuntimePatch: bounds inconsistent with positions');
    }
    return {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
    };
  }

  function copyFloat64(src, label) {
    if (!src || Object.prototype.toString.call(src) !== '[object Float64Array]') {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} must be Float64Array`);
    }
    return new Float64Array(src);
  }

  function copyUint32(src, label) {
    if (!src || Object.prototype.toString.call(src) !== '[object Uint32Array]') {
      throw new RangeError(`EngineTerrainRuntimePatch: ${label} must be Uint32Array`);
    }
    return new Uint32Array(src);
  }

  /** Area-weighted vertex normals from triangle faces (authored meshes may omit normals). */
  function deriveVertexNormals(positions, indices, vCount) {
    const normals = new Float32Array(vCount * 3);
    const triCount = (indices.length / 3) | 0;
    for (let t = 0; t < triCount; t++) {
      const ia = indices[t * 3];
      const ib = indices[t * 3 + 1];
      const ic = indices[t * 3 + 2];
      const n = triangleNormal(
        positions[ia * 3], positions[ia * 3 + 1], positions[ia * 3 + 2],
        positions[ib * 3], positions[ib * 3 + 1], positions[ib * 3 + 2],
        positions[ic * 3], positions[ic * 3 + 1], positions[ic * 3 + 2]
      );
      if (![n.x, n.y, n.z].every(Number.isFinite)) {
        throw new RangeError('EngineTerrainRuntimePatch: non-finite derived face normal');
      }
      for (const iv of [ia, ib, ic]) {
        normals[iv * 3] += n.x;
        normals[iv * 3 + 1] += n.y;
        normals[iv * 3 + 2] += n.z;
      }
    }
    for (let v = 0; v < vCount; v++) {
      const nx = normals[v * 3];
      const ny = normals[v * 3 + 1];
      const nz = normals[v * 3 + 2];
      const len = Math.hypot(nx, ny, nz);
      if (!(len > 0) || !Number.isFinite(len)) {
        throw new RangeError('EngineTerrainRuntimePatch: degenerate derived mesh normal');
      }
      normals[v * 3] = nx / len;
      normals[v * 3 + 1] = ny / len;
      normals[v * 3 + 2] = nz / len;
    }
    return normals;
  }

  function cellAndLocal(grid, x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)
      || x < grid.minX || x > grid.maxX || z < grid.minZ || z > grid.maxZ) {
      return null;
    }
    const u = (x - grid.minX) / grid.spacing;
    const v = (z - grid.minZ) / grid.spacing;
    let i = Math.floor(u);
    let j = Math.floor(v);
    if (i < 0) i = 0;
    if (j < 0) j = 0;
    if (i > grid.cells - 1) i = grid.cells - 1;
    if (j > grid.cells - 1) j = grid.cells - 1;
    return { i, j, fu: u - i, fv: v - j };
  }

  function faceNormalForSplit(positions, i00, i10, i01, i11, fu, fv) {
    let a;
    let b;
    let c;
    if (fu + fv <= 1) {
      a = i00;
      b = i10;
      c = i01;
    } else {
      a = i10;
      b = i11;
      c = i01;
    }
    const n = triangleNormal(
      positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
      positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
      positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]
    );
    if (n.y < 0) {
      n.x = -n.x;
      n.y = -n.y;
      n.z = -n.z;
    }
    return normalize3(n, 'face normal');
  }

  function rotateToWorld(local, frame) {
    return {
      x: frame.origin.x + local.x * frame.east.x + local.y * frame.up.x + local.z * frame.south.x,
      y: frame.origin.y + local.x * frame.east.y + local.y * frame.up.y + local.z * frame.south.y,
      z: frame.origin.z + local.x * frame.east.z + local.y * frame.up.z + local.z * frame.south.z,
    };
  }

  function rotateDirToWorld(local, frame) {
    return {
      x: local.x * frame.east.x + local.y * frame.up.x + local.z * frame.south.x,
      y: local.x * frame.east.y + local.y * frame.up.y + local.z * frame.south.y,
      z: local.x * frame.east.z + local.y * frame.up.z + local.z * frame.south.z,
    };
  }

  function worldToLocalPoint(world, frame) {
    const dx = finiteNumber(world.x, 'world.x') - frame.origin.x;
    const dy = finiteNumber(world.y, 'world.y') - frame.origin.y;
    const dz = finiteNumber(world.z, 'world.z') - frame.origin.z;
    const delta = { x: dx, y: dy, z: dz };
    return {
      x: dot3(delta, frame.east),
      y: dot3(delta, frame.up),
      z: dot3(delta, frame.south),
    };
  }

  function worldDirToLocal(dir, frame) {
    return {
      x: dir.x * frame.east.x + dir.y * frame.east.y + dir.z * frame.east.z,
      y: dir.x * frame.up.x + dir.y * frame.up.y + dir.z * frame.up.z,
      z: dir.x * frame.south.x + dir.y * frame.south.y + dir.z * frame.south.z,
    };
  }

  function clipRayAabb(ox, oy, oz, dx, dy, dz, bmin, bmax, tMin, tMax) {
    let t0 = tMin;
    let t1 = tMax;
    const axes = [
      [ox, dx, bmin.x - RAY_AABB_PAD, bmax.x + RAY_AABB_PAD],
      [oy, dy, bmin.y - RAY_AABB_PAD, bmax.y + RAY_AABB_PAD],
      [oz, dz, bmin.z - RAY_AABB_PAD, bmax.z + RAY_AABB_PAD],
    ];
    for (let a = 0; a < 3; a++) {
      const o = axes[a][0];
      const d = axes[a][1];
      const mn = axes[a][2];
      const mx = axes[a][3];
      if (Math.abs(d) < 1e-30) {
        if (o < mn || o > mx) return null;
        continue;
      }
      const inv = 1 / d;
      let ta = (mn - o) * inv;
      let tb = (mx - o) * inv;
      if (ta > tb) {
        const tmp = ta;
        ta = tb;
        tb = tmp;
      }
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
      if (t0 > t1) return null;
    }
    return { t0, t1 };
  }

  function intersectTriangle(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz) {
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    const px = dy * e2z - dz * e2y;
    const py = dz * e2x - dx * e2z;
    const pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < PARALLEL_DET) return null;
    const inv = 1 / det;
    const tx = ox - ax;
    const ty = oy - ay;
    const tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -TRI_EPS || u > 1 + TRI_EPS) return null;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < -TRI_EPS || u + v > 1 + TRI_EPS) return null;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (!Number.isFinite(t)) return null;
    return t;
  }

  function testCellTriangles(positions, indices, cells, i, j, ox, oy, oz, dx, dy, dz, tMin, tMax, best) {
    const count = cells + 1;
    const cell = j * cells + i;
    const base = cell * 2 * 3;
    for (let t = 0; t < 2; t++) {
      const ia = indices[base + t * 3];
      const ib = indices[base + t * 3 + 1];
      const ic = indices[base + t * 3 + 2];
      const hitT = intersectTriangle(
        ox, oy, oz, dx, dy, dz,
        positions[ia * 3], positions[ia * 3 + 1], positions[ia * 3 + 2],
        positions[ib * 3], positions[ib * 3 + 1], positions[ib * 3 + 2],
        positions[ic * 3], positions[ic * 3 + 1], positions[ic * 3 + 2]
      );
      best.tested += 1;
      if (hitT == null || hitT < tMin || hitT > tMax) continue;
      if (best.t == null || hitT < best.t) {
        best.t = hitT;
        best.ia = ia;
        best.ib = ib;
        best.ic = ic;
      }
    }
  }

  function traverseGridRay(positions, indices, grid, bounds, ox, oy, oz, dx, dy, dz, tMin, tMax) {
    const clip = clipRayAabb(ox, oy, oz, dx, dy, dz, bounds.min, bounds.max, tMin, tMax);
    if (!clip) return { t: null, tested: 0 };
    const best = { t: null, ia: 0, ib: 0, ic: 0, tested: 0 };
    const { cells, spacing, minX, minZ } = grid;
    let tEnter = clip.t0;
    const tExit = clip.t1;
    let sx = ox + dx * tEnter;
    let sz = oz + dz * tEnter;
    if (sx < grid.minX) sx = grid.minX;
    if (sx > grid.maxX) sx = grid.maxX;
    if (sz < grid.minZ) sz = grid.minZ;
    if (sz > grid.maxZ) sz = grid.maxZ;
    let i = Math.floor((sx - minX) / spacing);
    let j = Math.floor((sz - minZ) / spacing);
    if (i < 0) i = 0;
    if (j < 0) j = 0;
    if (i > cells - 1) i = cells - 1;
    if (j > cells - 1) j = cells - 1;
    const stepI = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepJ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaI = stepI === 0 ? Infinity : spacing / Math.abs(dx);
    const tDeltaJ = stepJ === 0 ? Infinity : spacing / Math.abs(dz);
    const nextPlaneI = stepI > 0 ? minX + (i + 1) * spacing : minX + i * spacing;
    const nextPlaneJ = stepJ > 0 ? minZ + (j + 1) * spacing : minZ + j * spacing;
    let tNextI = stepI === 0 ? Infinity : (nextPlaneI - ox) / dx;
    let tNextJ = stepJ === 0 ? Infinity : (nextPlaneJ - oz) / dz;
    const maxSteps = cells * 4 + 4;
    for (let step = 0; step < maxSteps; step++) {
      testCellTriangles(positions, indices, cells, i, j, ox, oy, oz, dx, dy, dz, tMin, tMax, best);
      const tCross = tNextI < tNextJ ? tNextI : tNextJ;
      if (best.t != null && best.t <= tCross) break;
      if (tCross > tExit + 1e-12) break;
      if (tNextI < tNextJ) {
        i += stepI;
        tNextI += tDeltaI;
      } else if (tNextJ < tNextI) {
        j += stepJ;
        tNextJ += tDeltaJ;
      } else {
        i += stepI;
        j += stepJ;
        tNextI += tDeltaI;
        tNextJ += tDeltaJ;
      }
      if (i < 0 || i >= cells || j < 0 || j >= cells) break;
    }
    return best;
  }

  /**
   * Shared query/transform runtime used by cooked load() and createAuthored().
   * Interpolation and XZ DDA live here once; both entry points reuse them.
   */
  function buildRuntimePatch(params) {
    const { body, anchor, frame, grid, verticalDatum, positions, normals, indices, bounds } = params;

    const mesh = {
      positions,
      normals,
      indices,
      vertexCount: grid.vertexCount,
      triangleCount: grid.triangleCount,
      bounds: {
        min: copyVec3(bounds.min),
        max: copyVec3(bounds.max),
      },
    };

    const transform = Object.freeze({
      origin: copyVec3(frame.origin),
      east: copyVec3(frame.east),
      up: copyVec3(frame.up),
      south: copyVec3(frame.south),
      north: copyVec3(frame.north),
      axes: Object.freeze({ x: 'east', y: 'up', z: 'south' }),
    });

    function localToWorld(local) {
      const p = vec3(local, 'local');
      return rotateToWorld(p, frame);
    }

    function worldToLocal(world) {
      return worldToLocalPoint(world, frame);
    }

    function heightAtCell(cell) {
      const i00 = cell.j * grid.count + cell.i, i01 = i00 + grid.count;
      return interpolateCell(mesh.positions[i00 * 3 + 1], mesh.positions[(i00 + 1) * 3 + 1],
        mesh.positions[i01 * 3 + 1], mesh.positions[(i01 + 1) * 3 + 1], cell.fu, cell.fv);
    }

    function queryHeightLocal(x, z) {
      const cell = cellAndLocal(grid, x, z);
      if (!cell) return null;
      const height = heightAtCell(cell);
      return Number.isFinite(height) ? height : null;
    }

    function queryLocal(x, z) {
      const cell = cellAndLocal(grid, x, z);
      if (!cell) return null;
      const { i, j, fu, fv } = cell;
      const i00 = j * grid.count + i;
      const i10 = i00 + 1;
      const i01 = i00 + grid.count;
      const i11 = i01 + 1;
      const height = heightAtCell(cell);
      if (!Number.isFinite(height)) return null;
      const normal = faceNormalForSplit(mesh.positions, i00, i10, i01, i11, fu, fv);
      return { height, normal, cell: { i, j, fu, fv } };
    }

    function queryWorld(world) {
      const local = worldToLocalPoint(world, frame);
      const q = queryLocal(local.x, local.z);
      if (!q) return null;
      const point = rotateToWorld({ x: local.x, y: q.height, z: local.z }, frame);
      const normal = rotateDirToWorld(q.normal, frame);
      return { point, normal, height: q.height, local: { x: local.x, y: q.height, z: local.z } };
    }

    function intersectRay(origin, direction, tMin, tMax) {
      return traceLocalRay(worldToLocalPoint(vec3(origin, 'ray.origin'), frame),
        worldDirToLocal(validateRayDirection(direction), frame), tMin, tMax);
    }

    function intersectLocalRay(origin, direction, tMin, tMax) {
      return traceLocalRay(vec3(origin, 'ray.origin'), validateRayDirection(direction), tMin, tMax);
    }

    function validateRayDirection(direction) {
      const d = vec3(direction, 'ray.direction');
      const dlen = hypot3(d);
      if (!Number.isFinite(dlen) || Math.abs(dlen - 1) > DIR_UNIT_ABS) {
        throw new RangeError('EngineTerrainRuntimePatch: ray direction must be normalized');
      }
      return d;
    }

    function traceLocalRay(o, d, tMin, tMax) {
      const t0 = finiteNumber(tMin, 'tMin');
      const t1 = finiteNumber(tMax, 'tMax');
      if (!(t1 >= t0)) throw new RangeError('EngineTerrainRuntimePatch: tMax must be >= tMin');
      const localO = o;
      const localD = d;
      const best = traverseGridRay(
        mesh.positions, mesh.indices, grid, bounds,
        localO.x, localO.y, localO.z, localD.x, localD.y, localD.z, t0, t1
      );
      if (best.t == null) return null;
      const lx = localO.x + localD.x * best.t;
      const ly = localO.y + localD.y * best.t;
      const lz = localO.z + localD.z * best.t;
      const n = triangleNormal(
        mesh.positions[best.ia * 3], mesh.positions[best.ia * 3 + 1], mesh.positions[best.ia * 3 + 2],
        mesh.positions[best.ib * 3], mesh.positions[best.ib * 3 + 1], mesh.positions[best.ib * 3 + 2],
        mesh.positions[best.ic * 3], mesh.positions[best.ic * 3 + 1], mesh.positions[best.ic * 3 + 2]
      );
      const nrm = n.y < 0 ? { x: -n.x, y: -n.y, z: -n.z } : n;
      const localN = normalize3(nrm, 'hit normal');
      const point = rotateToWorld({ x: lx, y: ly, z: lz }, frame);
      const normal = rotateDirToWorld(localN, frame);
      return {
        t: best.t,
        distance: best.t,
        point,
        normal,
        localPoint: { x: lx, y: ly, z: lz },
        trianglesTested: best.tested,
      };
    }

    return {
      version: 1,
      body,
      anchor,
      frame: {
        origin: copyVec3(frame.origin),
        east: copyVec3(frame.east),
        north: copyVec3(frame.north),
        up: copyVec3(frame.up),
        south: copyVec3(frame.south),
        axes: { x: 'east', y: 'up', z: 'south' },
      },
      grid: {
        halfExtent: grid.halfExtent,
        spacing: grid.spacing,
        cells: grid.cells,
        count: grid.count,
        minX: grid.minX,
        minZ: grid.minZ,
        maxX: grid.maxX,
        maxZ: grid.maxZ,
      },
      verticalDatum,
      mesh,
      transform,
      localToWorld,
      worldToLocal,
      queryLocal,
      queryHeightLocal,
      queryWorld,
      intersectRay,
      intersectLocalRay,
    };
  }

  /**
   * Load a cooked patch. `binary` is ArrayBuffer or typed-array view.
   * Optional opts.heightGrid supplies decodeMeshBinary (else window.EngineTerrainHeightGrid).
   */
  function load(manifest, binary, opts) {
    validateVersion(manifest);
    validateAxes(manifest.axes);
    const verticalDatum = validateDatum(manifest.verticalDatum);
    const body = validateBody(manifest.body);
    const anchor = validateAnchor(manifest.anchor, verticalDatum);
    const frame = validateFrame(manifest.frame);
    const grid = validateGrid(manifest.grid, manifest.mesh);
    const heightGrid = requireHeightGrid(opts);
    const decoded = heightGrid.decodeMeshBinary(binary, meshLayoutFromManifest(manifest.mesh));
    const bounds = validateDecodedMesh(decoded, grid, manifest.bounds);

    return buildRuntimePatch({
      body,
      anchor,
      frame,
      grid,
      verticalDatum,
      positions: decoded.positions,
      normals: decoded.normals,
      indices: decoded.indices,
      bounds,
    });
  }

  /**
   * Authored local-meter regular triangle heightfield (no cooked binary/manifest).
   * Reuses the same query/ray/transform runtime as load(). Copies mesh arrays.
   * verticalDatum reports authored-local-meter provenance only.
   */
  function createAuthored(spec, opts) {
    void opts;
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      throw new RangeError('EngineTerrainRuntimePatch: authored spec object required');
    }
    const body = validateBody(spec.body);
    const anchor = validateAuthoredAnchor(spec.anchor);
    const frame = validateFrame(spec.frame);
    const grid = validateAuthoredGrid(spec.grid);
    if (!spec.mesh || typeof spec.mesh !== 'object') {
      throw new RangeError('EngineTerrainRuntimePatch: authored mesh required');
    }
    // Reject unexpected buffers before making owned copies; grid counts bound allocations.
    if (spec.mesh.positions?.length !== grid.vertexCount * 3
      || spec.mesh.indices?.length !== grid.triangleCount * 3
      || (spec.mesh.normals != null && spec.mesh.normals.length !== grid.vertexCount * 3)) {
      throw new RangeError('EngineTerrainRuntimePatch: mesh section counts inconsistent with grid');
    }
    const positions = copyFloat64(spec.mesh.positions, 'mesh.positions');
    const indices = copyUint32(spec.mesh.indices, 'mesh.indices');
    const bounds = validateMeshGeometry(positions, indices, grid, spec.mesh.bounds);
    let normals;
    if (spec.mesh.normals != null) {
      if (Object.prototype.toString.call(spec.mesh.normals) !== '[object Float32Array]') {
        throw new RangeError('EngineTerrainRuntimePatch: mesh.normals must be Float32Array when provided');
      }
      normals = new Float32Array(spec.mesh.normals);
      validateMeshNormals(normals, grid.vertexCount);
    } else {
      normals = deriveVertexNormals(positions, indices, grid.vertexCount);
    }

    return buildRuntimePatch({
      body,
      anchor,
      frame,
      grid,
      verticalDatum: {
        input: AUTHORED_VERTICAL_DATUM.input,
        application: AUTHORED_VERTICAL_DATUM.application,
      },
      positions,
      normals,
      indices,
      bounds,
    });
  }

  const api = {
    MAX_CELLS,
    MAX_VERTICES,
    MAX_LOCAL_METERS,
    MERCATOR_MAX_LAT,
    AUTHORED_VERTICAL_DATUM,
    load,
    createAuthored,
  };

  if (typeof window !== 'undefined') window.EngineTerrainRuntimePatch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
