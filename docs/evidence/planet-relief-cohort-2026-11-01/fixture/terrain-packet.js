(function () {
  /**
   * Shared GPU terrain patch packet: header + height grid as float32 storage.
   * Packs a loaded EngineTerrainRuntimePatch into scene-relative f32 for web/native.
   * No fetch, cooking, Jolt, or renderer activation.
   */
  const VERSION = 1;
  const VERSION_2 = 2;
  const MAX_CELLS = 512;
  const MAX_PATCHES = 16;
  const HEADER_FLOATS = 32;
  const HEIGHT_FLOATS = (MAX_CELLS + 1) * (MAX_CELLS + 1);
  /** Fixed storage budget (~1.1 MiB), enough for header + 513² heights. */
  const CAPACITY_BYTES = Math.floor((1.1 * 1024 * 1024) / 4) * 4;
  const CAPACITY_FLOATS = CAPACITY_BYTES / 4;
  /** v2 directory: offsets[i] live in slots 8..23 (up to 16 patches). */
  const DIR_PATCH_COUNT = 2;
  const DIR_USED_FLOAT_COUNT = 3;
  const DIR_OFFSET_BASE = 8;

  const HDR_VERSION = 0;
  const HDR_ENABLED = 1;
  const HDR_CELLS = 2;
  const HDR_SPACING = 3;
  const HDR_MIN_X = 4;
  const HDR_MAX_X = 5;
  const HDR_MIN_Z = 6;
  const HDR_MAX_Z = 7;
  const HDR_MIN_Y = 8;
  const HDR_MAX_Y = 9;
  const HDR_ORIGIN_X = 10;
  const HDR_ORIGIN_Y = 11;
  const HDR_ORIGIN_Z = 12;
  const HDR_EAST_X = 13;
  const HDR_EAST_Y = 14;
  const HDR_EAST_Z = 15;
  const HDR_UP_X = 16;
  const HDR_UP_Y = 17;
  const HDR_UP_Z = 18;
  const HDR_SOUTH_X = 19;
  const HDR_SOUTH_Y = 20;
  const HDR_SOUTH_Z = 21;
  // 22..31 reserved

  function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new RangeError(`EngineTerrainGpuPacket: ${label} must be a finite number`);
    }
    return value;
  }

  function vec3(src, label) {
    if (!src || typeof src !== 'object') {
      throw new RangeError(`EngineTerrainGpuPacket: ${label} must be an xyz object`);
    }
    return {
      x: finiteNumber(src.x, `${label}.x`),
      y: finiteNumber(src.y, `${label}.y`),
      z: finiteNumber(src.z, `${label}.z`),
    };
  }

  function usedFloats(cells) {
    const c = finiteNumber(cells, 'cells');
    if (!Number.isInteger(c) || c < 0 || c > MAX_CELLS) {
      throw new RangeError(`EngineTerrainGpuPacket: cells must be integer in [0, ${MAX_CELLS}]`);
    }
    return HEADER_FLOATS + (c + 1) * (c + 1);
  }

  function writeDisabledHeader(out) {
    out.fill(0);
    out[HDR_VERSION] = VERSION;
    out[HDR_ENABLED] = 0;
    return out;
  }

  /** Disabled packet: header-only float32 view (enabled=0). */
  function packDisabled() {
    return writeDisabledHeader(new Float32Array(HEADER_FLOATS));
  }

  function patchCells(patch, label) {
    if (!patch || typeof patch !== 'object') {
      throw new RangeError(`EngineTerrainGpuPacket: ${label} must be a runtime patch`);
    }
    const grid = patch.grid;
    if (!grid) throw new RangeError(`EngineTerrainGpuPacket: ${label}.grid required`);
    const cells = finiteNumber(grid.cells, `${label}.grid.cells`);
    if (!Number.isInteger(cells) || cells < 1 || cells > MAX_CELLS) {
      throw new RangeError(`EngineTerrainGpuPacket: ${label}.grid.cells must be in [1, ${MAX_CELLS}]`);
    }
    return cells;
  }

  function requireBody(patch, label) {
    const body = patch.body;
    if (!body || typeof body !== 'object') {
      throw new RangeError(`EngineTerrainGpuPacket: ${label}.body required`);
    }
    if (!(body.radius > 0)) throw new RangeError(`EngineTerrainGpuPacket: ${label}.body.radius must be positive`);
    return {
      center: vec3(body.center, `${label}.body.center`),
      radius: finiteNumber(body.radius, `${label}.body.radius`),
      geodeticModel: body.geodeticModel || 'sphere',
    };
  }

  function requireDatum(patch, label) {
    const datum = patch.verticalDatum;
    if (!datum || typeof datum !== 'object') {
      throw new RangeError(`EngineTerrainGpuPacket: ${label}.verticalDatum required`);
    }
    if (typeof datum.input !== 'string' || typeof datum.application !== 'string') {
      throw new RangeError(`EngineTerrainGpuPacket: ${label}.verticalDatum input/application required`);
    }
    return { input: datum.input, application: datum.application, algorithm: datum.algorithm };
  }

  function sameBody(a, b) {
    return a.radius === b.radius
      && a.center.x === b.center.x
      && a.center.y === b.center.y
      && a.center.z === b.center.z
      && a.geodeticModel === b.geodeticModel;
  }

  function sameDatum(a, b) {
    return a.input === b.input && a.application === b.application && a.algorithm === b.algorithm;
  }

  /**
   * Pack 1..16 resident runtime patches into one binding-16 buffer.
   * length===1 returns the exact v1 pack() result. length>1 writes a v2 directory
   * (32 floats) then sequential full v1 packets. Budget checked before pack/alloc.
   * @param {object[]} patches unique EngineTerrainRuntimePatch results (same body+datum)
   * @param {object} origin explicit scene renderOrigin {x,y,z}
   * @returns {Float32Array}
   */
  function packCollection(patches, origin) {
    if (!Array.isArray(patches)) {
      throw new RangeError('EngineTerrainGpuPacket: packCollection requires a patches array');
    }
    const n = patches.length;
    if (!Number.isInteger(n) || n < 1 || n > MAX_PATCHES) {
      throw new RangeError(`EngineTerrainGpuPacket: packCollection length must be in [1, ${MAX_PATCHES}]`);
    }
    for (let i = 0; i < n; i++) {
      if (patches[i] == null || typeof patches[i] !== 'object') {
        throw new RangeError(`EngineTerrainGpuPacket: patches[${i}] corrupt`);
      }
      for (let j = i + 1; j < n; j++) {
        if (patches[i] === patches[j]) {
          throw new RangeError('EngineTerrainGpuPacket: packCollection patches must be unique');
        }
      }
    }
    if (n === 1) {
      return pack(patches[0], origin);
    }
    if (origin == null) {
      throw new RangeError(
        'EngineTerrainGpuPacket: enabled patch requires explicit renderOrigin (no implicit zero)'
      );
    }
    vec3(origin, 'renderOrigin');

    const bodies = [];
    const datums = [];
    const cellCounts = [];
    let payloadFloats = 0;
    for (let i = 0; i < n; i++) {
      const label = `patches[${i}]`;
      cellCounts.push(patchCells(patches[i], label));
      bodies.push(requireBody(patches[i], label));
      datums.push(requireDatum(patches[i], label));
      payloadFloats += usedFloats(cellCounts[i]);
      if (!sameBody(bodies[0], bodies[i])) {
        throw new RangeError('EngineTerrainGpuPacket: packCollection patches must share body center/radius');
      }
      if (!sameDatum(datums[0], datums[i])) {
        throw new RangeError('EngineTerrainGpuPacket: packCollection patches must share verticalDatum');
      }
    }
    const usedFloatCount = HEADER_FLOATS + payloadFloats;
    if (usedFloatCount > CAPACITY_FLOATS) {
      throw new RangeError('EngineTerrainGpuPacket: packCollection exceeds capacity');
    }

    const out = new Float32Array(usedFloatCount);
    out[HDR_VERSION] = VERSION_2;
    out[HDR_ENABLED] = 1;
    out[DIR_PATCH_COUNT] = n;
    out[DIR_USED_FLOAT_COUNT] = usedFloatCount;

    let cursor = HEADER_FLOATS;
    for (let i = 0; i < n; i++) {
      const packed = pack(patches[i], origin);
      if (cursor + packed.length > usedFloatCount) {
        throw new RangeError('EngineTerrainGpuPacket: packCollection layout overrun');
      }
      out[DIR_OFFSET_BASE + i] = cursor;
      out.set(packed, cursor);
      cursor += packed.length;
    }
    if (cursor !== usedFloatCount) {
      throw new RangeError('EngineTerrainGpuPacket: packCollection usedFloatCount mismatch');
    }
    if (!out.every(Number.isFinite)) {
      throw new RangeError('EngineTerrainGpuPacket: float32 overflow or spacing underflow');
    }
    return out;
  }

  /**
   * Pack loaded runtime patch for GPU storage.
   * @param {object|null|undefined} patch EngineTerrainRuntimePatch load() result, or null
   * @param {object} [origin] explicit scene renderOrigin {x,y,z}; required when patch enabled
   * @returns {Float32Array} tightly sized packet (header + heights); do not upload unused capacity
   */
  function pack(patch, origin) {
    if (patch == null) {
      return packDisabled();
    }
    if (origin == null) {
      throw new RangeError(
        'EngineTerrainGpuPacket: enabled patch requires explicit renderOrigin (no implicit zero)'
      );
    }
    const renderOrigin = vec3(origin, 'renderOrigin');
    const grid = patch.grid;
    if (!grid) throw new RangeError('EngineTerrainGpuPacket: patch.grid required');
    const cells = finiteNumber(grid.cells, 'grid.cells');
    if (!Number.isInteger(cells) || cells < 1 || cells > MAX_CELLS) {
      throw new RangeError(`EngineTerrainGpuPacket: grid.cells must be in [1, ${MAX_CELLS}]`);
    }
    const count = cells + 1;
    const spacing = finiteNumber(grid.spacing, 'grid.spacing');
    if (!(spacing > 0)) throw new RangeError('EngineTerrainGpuPacket: spacing must be positive');
    const minX = finiteNumber(grid.minX != null ? grid.minX : -grid.halfExtent, 'grid.minX');
    const maxX = finiteNumber(grid.maxX != null ? grid.maxX : grid.halfExtent, 'grid.maxX');
    const minZ = finiteNumber(grid.minZ != null ? grid.minZ : -grid.halfExtent, 'grid.minZ');
    const maxZ = finiteNumber(grid.maxZ != null ? grid.maxZ : grid.halfExtent, 'grid.maxZ');

    const mesh = patch.mesh;
    if (!mesh || !(mesh.positions instanceof Float64Array)) {
      throw new RangeError('EngineTerrainGpuPacket: patch.mesh.positions Float64Array required');
    }
    if (mesh.positions.length < count * count * 3) {
      throw new RangeError('EngineTerrainGpuPacket: mesh positions shorter than grid');
    }

    const frame = patch.frame || patch.transform;
    if (!frame) throw new RangeError('EngineTerrainGpuPacket: patch.frame/transform required');
    const frameOrigin = vec3(frame.origin, 'frame.origin');
    const east = vec3(frame.east, 'frame.east');
    const up = vec3(frame.up, 'frame.up');
    const south = frame.south
      ? vec3(frame.south, 'frame.south')
      : {
        x: -finiteNumber(frame.north.x, 'frame.north.x'),
        y: -finiteNumber(frame.north.y, 'frame.north.y'),
        z: -finiteNumber(frame.north.z, 'frame.north.z'),
      };
    const axes = frame.axes || (patch.transform && patch.transform.axes);
    if (axes && (axes.x !== 'east' || axes.y !== 'up' || axes.z !== 'south')) {
      throw new RangeError('EngineTerrainGpuPacket: axes must be east/up/south');
    }

    const floats = usedFloats(cells);
    if (floats > CAPACITY_FLOATS) {
      throw new RangeError('EngineTerrainGpuPacket: packed size exceeds capacity');
    }
    const out = new Float32Array(floats);
    out[HDR_VERSION] = VERSION;
    out[HDR_ENABLED] = 1;
    out[HDR_CELLS] = cells;
    out[HDR_SPACING] = spacing;
    out[HDR_MIN_X] = minX;
    out[HDR_MAX_X] = maxX;
    out[HDR_MIN_Z] = minZ;
    out[HDR_MAX_Z] = maxZ;

    // f64 subtract before f32 store — never invent body/global origin.
    out[HDR_ORIGIN_X] = frameOrigin.x - renderOrigin.x;
    out[HDR_ORIGIN_Y] = frameOrigin.y - renderOrigin.y;
    out[HDR_ORIGIN_Z] = frameOrigin.z - renderOrigin.z;
    out[HDR_EAST_X] = east.x;
    out[HDR_EAST_Y] = east.y;
    out[HDR_EAST_Z] = east.z;
    out[HDR_UP_X] = up.x;
    out[HDR_UP_Y] = up.y;
    out[HDR_UP_Z] = up.z;
    out[HDR_SOUTH_X] = south.x;
    out[HDR_SOUTH_Y] = south.y;
    out[HDR_SOUTH_Z] = south.z;

    let minY = Infinity;
    let maxY = -Infinity;
    const heights = out.subarray(HEADER_FLOATS);
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < count; i++) {
        const y = mesh.positions[(j * count + i) * 3 + 1];
        if (!Number.isFinite(y)) {
          throw new RangeError('EngineTerrainGpuPacket: non-finite height');
        }
        heights[j * count + i] = y;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (mesh.bounds && mesh.bounds.min && mesh.bounds.max) {
      minY = Math.min(minY, finiteNumber(mesh.bounds.min.y, 'bounds.min.y'));
      maxY = Math.max(maxY, finiteNumber(mesh.bounds.max.y, 'bounds.max.y'));
    }
    out[HDR_MIN_Y] = minY;
    out[HDR_MAX_Y] = maxY;
    if (!out.every(Number.isFinite) || out[HDR_SPACING] <= 0) {
      throw new RangeError('EngineTerrainGpuPacket: float32 overflow or spacing underflow');
    }
    return out;
  }

  /**
   * Optional CPU mirror of the GPU heightfield ray (local space, same split/DDA bounds).
   * Useful for deterministic contract tests; not a second cooker.
   */
  function mirrorIntersectPacked(packet, originLocal, dirLocal, tMin, tMax) {
    if (!(packet instanceof Float32Array)) {
      throw new RangeError('EngineTerrainGpuPacket: packet Float32Array required');
    }
    if (!(packet[HDR_ENABLED] > 0.5)) return null;
    const cells = packet[HDR_CELLS] | 0;
    const spacing = packet[HDR_SPACING];
    const minX = packet[HDR_MIN_X];
    const maxX = packet[HDR_MAX_X];
    const minZ = packet[HDR_MIN_Z];
    const maxZ = packet[HDR_MAX_Z];
    const minY = packet[HDR_MIN_Y];
    const maxY = packet[HDR_MAX_Y];
    const count = cells + 1;
    const heights = packet.subarray(HEADER_FLOATS);
    const pad = 1e-6;
    const TRI_EPS = 1e-9;
    const PARALLEL_DET = 1e-18;

    function clipAabb(ox, oy, oz, dx, dy, dz) {
      let t0 = tMin;
      let t1 = tMax;
      const axes = [
        [ox, dx, minX - pad, maxX + pad],
        [oy, dy, minY - pad, maxY + pad],
        [oz, dz, minZ - pad, maxZ + pad],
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

    function corner(i, j) {
      return {
        x: minX + i * spacing,
        y: heights[j * count + i],
        z: minZ + j * spacing,
      };
    }

    function intersectTri(ox, oy, oz, dx, dy, dz, a, b, c) {
      const e1x = b.x - a.x;
      const e1y = b.y - a.y;
      const e1z = b.z - a.z;
      const e2x = c.x - a.x;
      const e2y = c.y - a.y;
      const e2z = c.z - a.z;
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < PARALLEL_DET) return null;
      const inv = 1 / det;
      const tx = ox - a.x;
      const ty = oy - a.y;
      const tz = oz - a.z;
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < -TRI_EPS || u > 1 + TRI_EPS) return null;
      const qx = ty * e1z - tz * e1y;
      const qy = tz * e1x - tx * e1z;
      const qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < -TRI_EPS || u + v > 1 + TRI_EPS) return null;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      return Number.isFinite(t) ? t : null;
    }

    const ox = originLocal.x;
    const oy = originLocal.y;
    const oz = originLocal.z;
    const dx = dirLocal.x;
    const dy = dirLocal.y;
    const dz = dirLocal.z;
    const clip = clipAabb(ox, oy, oz, dx, dy, dz);
    if (!clip) return null;
    let bestT = null;
    let bestN = null;
    let sx = ox + dx * clip.t0;
    let sz = oz + dz * clip.t0;
    if (sx < minX) sx = minX;
    if (sx > maxX) sx = maxX;
    if (sz < minZ) sz = minZ;
    if (sz > maxZ) sz = maxZ;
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
    const maxSteps = 2 * cells + 8;
    for (let step = 0; step < maxSteps; step++) {
      const a = corner(i, j);
      const b = corner(i + 1, j);
      const c = corner(i, j + 1);
      const d = corner(i + 1, j + 1);
      // Topology matches runtime: [a,c,b] and [b,c,d]
      for (const tri of [[a, c, b], [b, c, d]]) {
        const hitT = intersectTri(ox, oy, oz, dx, dy, dz, tri[0], tri[1], tri[2]);
        if (hitT == null || hitT < tMin || hitT > tMax) continue;
        if (bestT == null || hitT < bestT) {
          bestT = hitT;
          let nx = (tri[1].y - tri[0].y) * (tri[2].z - tri[0].z)
            - (tri[1].z - tri[0].z) * (tri[2].y - tri[0].y);
          let ny = (tri[1].z - tri[0].z) * (tri[2].x - tri[0].x)
            - (tri[1].x - tri[0].x) * (tri[2].z - tri[0].z);
          let nz = (tri[1].x - tri[0].x) * (tri[2].y - tri[0].y)
            - (tri[1].y - tri[0].y) * (tri[2].x - tri[0].x);
          if (ny < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          const len = Math.hypot(nx, ny, nz);
          bestN = len > 0 ? { x: nx / len, y: ny / len, z: nz / len } : { x: 0, y: 1, z: 0 };
        }
      }
      const tCross = tNextI < tNextJ ? tNextI : tNextJ;
      if (bestT != null && bestT <= tCross) break;
      if (tCross > clip.t1 + 1e-12) break;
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
    if (bestT == null) return null;
    return { t: bestT, normal: bestN };
  }

  function createUploadState() {
    let currentPatch;
    let currentRevision;
    let header = null;
    let frameOrigin = null;
    let fullUploads = 0;
    let headerUploads = 0;
    let bytes = 0;

    function update(patch, origin, revision, write) {
      if (typeof write !== 'function') throw new TypeError('terrain upload write callback required');
      if (!Number.isSafeInteger(revision) || revision < 0) throw new RangeError('terrain revision must be a nonnegative safe integer');
      patch = patch ?? null;
      if (header === null || patch !== currentPatch || revision !== currentRevision) {
        const data = pack(patch, origin);
        const nextHeader = data.slice(0, HEADER_FLOATS);
        const source = patch?.frame || patch?.transform;
        const nextOrigin = source ? vec3(source.origin, 'frame.origin') : null;
        write(data);
        // Publish only after the host accepted the write. Mesh/transform are
        // immutable until a new object or explicit revision is supplied.
        header = nextHeader;
        frameOrigin = nextOrigin;
        currentPatch = patch;
        currentRevision = revision;
        fullUploads++;
        bytes += data.byteLength;
        return;
      }
      if (!patch) return;
      const renderOrigin = vec3(origin, 'renderOrigin');
      const x = Math.fround(frameOrigin.x - renderOrigin.x);
      const y = Math.fround(frameOrigin.y - renderOrigin.y);
      const z = Math.fround(frameOrigin.z - renderOrigin.z);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new RangeError('terrain header float32 overflow');
      // Compare the GPU representation, not f64 world motion below its ULP.
      if (Object.is(x, header[HDR_ORIGIN_X]) && Object.is(y, header[HDR_ORIGIN_Y])
          && Object.is(z, header[HDR_ORIGIN_Z])) return;
      const data = header.slice();
      data[HDR_ORIGIN_X] = x;
      data[HDR_ORIGIN_Y] = y;
      data[HDR_ORIGIN_Z] = z;
      const nextHeader = data.slice();
      write(data);
      header = nextHeader;
      headerUploads++;
      bytes += data.byteLength;
    }
    return { update, stats: () => ({ fullUploads, headerUploads, bytes }) };
  }

  /** Immutable atlas membership is cached; only changed rebases upload headers. */
  function createCollectionUploadState() {
    let current = null;
    let currentRevision = null;
    let states = [];
    let offsets = [];
    let fullUploads = 0;
    let headerUploads = 0;
    let bytes = 0;
    function update(patches, origin, revision, write) {
      if (!Number.isSafeInteger(revision) || revision < 0 || typeof write !== 'function') throw new TypeError('terrain atlas: revision/write required');
      if (!Array.isArray(patches)) throw new TypeError('terrain atlas: patches array required');
      const changed = currentRevision !== revision || !current || patches.length !== current.length
        || patches.some((p, i) => p !== current[i]);
      if (changed) {
        const data = patches.length ? packCollection(patches, origin) : packDisabled();
        const nextStates = [], nextOffsets = [];
        for (let i = 0; i < patches.length; i++) {
          const state = createUploadState();
          state.update(patches[i], origin, revision, () => {});
          nextStates.push(state);
          nextOffsets.push(patches.length === 1 ? 0 : data[DIR_OFFSET_BASE + i] * 4);
        }
        write(data, 0);
        current = patches.slice(); currentRevision = revision;
        states = nextStates; offsets = nextOffsets;
        fullUploads++; bytes += data.byteLength;
        return;
      }
      for (let i = 0; i < states.length; i++) {
        states[i].update(current[i], origin, revision, data => {
          write(data, offsets[i]); bytes += data.byteLength; headerUploads++;
        });
      }
    }
    return { update, stats: () => ({ fullUploads, headerUploads, bytes }) };
  }

  const api = {
    createCollectionUploadState,
    createUploadState,
    VERSION,
    VERSION_2,
    MAX_CELLS,
    MAX_PATCHES,
    HEADER_FLOATS,
    HEIGHT_FLOATS,
    CAPACITY_FLOATS,
    CAPACITY_BYTES,
    DIR_PATCH_COUNT,
    DIR_USED_FLOAT_COUNT,
    DIR_OFFSET_BASE,
    HDR_VERSION,
    HDR_ENABLED,
    HDR_CELLS,
    HDR_SPACING,
    HDR_MIN_X,
    HDR_MAX_X,
    HDR_MIN_Z,
    HDR_MAX_Z,
    HDR_MIN_Y,
    HDR_MAX_Y,
    HDR_ORIGIN_X,
    HDR_ORIGIN_Y,
    HDR_ORIGIN_Z,
    HDR_EAST_X,
    HDR_EAST_Y,
    HDR_EAST_Z,
    HDR_UP_X,
    HDR_UP_Y,
    HDR_UP_Z,
    HDR_SOUTH_X,
    HDR_SOUTH_Y,
    HDR_SOUTH_Z,
    usedFloats,
    packDisabled,
    pack,
    packCollection,
    mirrorIntersectPacked,
  };

  if (typeof window !== 'undefined') window.EngineTerrainGpuPacket = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
