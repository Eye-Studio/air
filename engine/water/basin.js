(function () {
  /**
   * Local-meter lake/island height basin. Shared CPU source for render + collision
   * meshes. No Jolt handles, no globe-sized f32 world coordinates, no RNG.
   */
  const DEFAULTS = Object.freeze({
    groundHeight: 0,
    waterLevel: -1,
    lakeRadius: 210,
    maxDepth: 12,
    islandRadius: 32,
    islandTop: 3,
    halfExtent: 256,
    spacing: 2,
    islandCenter: Object.freeze({ x: 0, z: 0 }),
  });

  const MAX_CELLS = 512;
  const MAX_VERTICES = (MAX_CELLS + 1) * (MAX_CELLS + 1);
  /** Mesh/grid stay in a local tangent patch; reject planet-scale extents. */
  const MAX_LOCAL_METERS = 4096;
  const MAX_FRAME_ORIGIN_M = 10000;

  function finiteNumber(value, label) {
    const n = +value;
    if (!Number.isFinite(n)) throw new Error(`EngineWaterBasin: ${label} must be finite`);
    return n;
  }

  function clamp01(t) {
    return Math.max(0, Math.min(1, t));
  }

  function smooth01(t) {
    const x = clamp01(t);
    return x * x * (3 - 2 * x);
  }

  function integerCells(halfExtent, spacing) {
    const span = 2 * halfExtent;
    const raw = span / spacing;
    if (!Number.isFinite(raw)) {
      throw new Error('EngineWaterBasin: grid cell count is not finite');
    }
    const cells = Math.round(raw);
    if (Math.abs(raw - cells) > 1e-9) {
      throw new Error(
        `EngineWaterBasin: 2*halfExtent/spacing must be an integer cell count (got ${raw})`
      );
    }
    if (!Number.isInteger(cells) || cells < 2) {
      throw new Error(`EngineWaterBasin: integer grid budget requires cells>=2, got ${cells}`);
    }
    if (cells > MAX_CELLS) {
      throw new Error(`EngineWaterBasin: cell count ${cells} exceeds budget ${MAX_CELLS}`);
    }
    const vertices = (cells + 1) * (cells + 1);
    if (vertices > MAX_VERTICES) {
      throw new Error(`EngineWaterBasin: vertex count ${vertices} exceeds budget ${MAX_VERTICES}`);
    }
    return cells;
  }

  function validateFrame(frame) {
    if (frame == null) return null;
    if (typeof frame !== 'object') throw new Error('EngineWaterBasin: frame must be an object');
    const origin = frame.origin;
    const quaternion = frame.quaternion;
    if (!origin || !quaternion) {
      throw new Error('EngineWaterBasin: frame requires origin and quaternion');
    }
    const ox = finiteNumber(origin.x, 'frame.origin.x');
    const oy = finiteNumber(origin.y, 'frame.origin.y');
    const oz = finiteNumber(origin.z, 'frame.origin.z');
    const mag = Math.hypot(ox, oy, oz);
    if (mag > MAX_FRAME_ORIGIN_M) {
      throw new Error(
        `EngineWaterBasin: frame origin ${mag}m exceeds local ${MAX_FRAME_ORIGIN_M}m (no globe f32)`
      );
    }
    const qx = finiteNumber(quaternion.x, 'frame.quaternion.x');
    const qy = finiteNumber(quaternion.y, 'frame.quaternion.y');
    const qz = finiteNumber(quaternion.z, 'frame.quaternion.z');
    const qw = finiteNumber(quaternion.w, 'frame.quaternion.w');
    const qn = Math.hypot(qx, qy, qz, qw);
    if (!(qn > 0.5) || !Number.isFinite(qn)) {
      throw new Error('EngineWaterBasin: frame quaternion must be finite and non-zero');
    }
    return {
      origin: { x: ox, y: oy, z: oz },
      quaternion: { x: qx / qn, y: qy / qn, z: qz / qn, w: qw / qn },
    };
  }

  function createDescriptor(partial) {
    const src = partial && typeof partial === 'object' ? partial : {};
    const islandIn = src.islandCenter || DEFAULTS.islandCenter;
    const desc = {
      groundHeight: finiteNumber(
        src.groundHeight != null ? src.groundHeight : DEFAULTS.groundHeight,
        'groundHeight'
      ),
      waterLevel: finiteNumber(
        src.waterLevel != null ? src.waterLevel : DEFAULTS.waterLevel,
        'waterLevel'
      ),
      lakeRadius: finiteNumber(
        src.lakeRadius != null ? src.lakeRadius : DEFAULTS.lakeRadius,
        'lakeRadius'
      ),
      maxDepth: finiteNumber(src.maxDepth != null ? src.maxDepth : DEFAULTS.maxDepth, 'maxDepth'),
      islandRadius: finiteNumber(
        src.islandRadius != null ? src.islandRadius : DEFAULTS.islandRadius,
        'islandRadius'
      ),
      islandTop: finiteNumber(
        src.islandTop != null ? src.islandTop : DEFAULTS.islandTop,
        'islandTop'
      ),
      halfExtent: finiteNumber(
        src.halfExtent != null ? src.halfExtent : DEFAULTS.halfExtent,
        'halfExtent'
      ),
      spacing: finiteNumber(src.spacing != null ? src.spacing : DEFAULTS.spacing, 'spacing'),
      islandCenter: {
        x: finiteNumber(islandIn.x, 'islandCenter.x'),
        z: finiteNumber(islandIn.z, 'islandCenter.z'),
      },
      frame: validateFrame(src.frame),
    };
    validateDescriptor(desc);
    return desc;
  }

  function validateDescriptor(desc) {
    if (!desc || typeof desc !== 'object') throw new Error('EngineWaterBasin: descriptor required');
    const halfExtent = finiteNumber(desc.halfExtent, 'halfExtent');
    const spacing = finiteNumber(desc.spacing, 'spacing');
    const lakeRadius = finiteNumber(desc.lakeRadius, 'lakeRadius');
    const islandRadius = finiteNumber(desc.islandRadius, 'islandRadius');
    const maxDepth = finiteNumber(desc.maxDepth, 'maxDepth');
    const groundHeight = finiteNumber(desc.groundHeight, 'groundHeight');
    const waterLevel = finiteNumber(desc.waterLevel, 'waterLevel');
    const islandTop = finiteNumber(desc.islandTop, 'islandTop');
    const cx = finiteNumber(desc.islandCenter?.x, 'islandCenter.x');
    const cz = finiteNumber(desc.islandCenter?.z, 'islandCenter.z');

    if (!(halfExtent > 0) || halfExtent > MAX_LOCAL_METERS) {
      throw new Error(`EngineWaterBasin: halfExtent must be in (0, ${MAX_LOCAL_METERS}]`);
    }
    if (!(spacing > 0) || spacing > halfExtent) {
      throw new Error('EngineWaterBasin: spacing must be in (0, halfExtent]');
    }
    if (!(lakeRadius > 0) || lakeRadius >= halfExtent) {
      throw new Error('EngineWaterBasin: lakeRadius must be in (0, halfExtent)');
    }
    if (!(islandRadius > 0) || islandRadius >= lakeRadius) {
      throw new Error('EngineWaterBasin: islandRadius must be in (0, lakeRadius)');
    }
    if (!(maxDepth > 0)) throw new Error('EngineWaterBasin: maxDepth must be > 0');
    if (Math.max(Math.abs(groundHeight), Math.abs(waterLevel), Math.abs(islandTop),
      Math.abs(waterLevel-maxDepth)) > MAX_LOCAL_METERS) {
      throw new Error('EngineWaterBasin: heights exceed local-meter patch');
    }
    if (!(islandTop > waterLevel)) {
      throw new Error('EngineWaterBasin: islandTop must be above waterLevel');
    }
    if (waterLevel >= groundHeight) {
      throw new Error('EngineWaterBasin: waterLevel must be below groundHeight');
    }
    if (Math.hypot(cx, cz) + lakeRadius >= halfExtent) {
      throw new Error('EngineWaterBasin: island/lake must stay inside the local patch');
    }
    integerCells(halfExtent, spacing);
    if (desc.frame) validateFrame(desc.frame);
    return true;
  }

  function islandBeachWidth(desc) {
    return desc.islandRadius * 0.4;
  }

  function outerBeachWidth(desc) {
    return Math.min(24, desc.halfExtent - desc.lakeRadius
      - Math.max(Math.abs(desc.islandCenter.x), Math.abs(desc.islandCenter.z)));
  }

  function profileHeight(desc, x, z) {
    const dx = x - desc.islandCenter.x;
    const dz = z - desc.islandCenter.z;
    const r = Math.hypot(dx, dz);
    const islandR = desc.islandRadius;
    const lakeR = desc.lakeRadius;
    const waterL = desc.waterLevel;
    const bed = waterL - desc.maxDepth;
    const ground = desc.groundHeight;
    const top = desc.islandTop;
    const islandBeach = islandBeachWidth(desc);
    const outerBeach = outerBeachWidth(desc);

    if (r >= lakeR + outerBeach) return ground;
    if (r >= lakeR) {
      const t = smooth01((r - lakeR) / Math.max(outerBeach, 1e-12));
      return waterL + (ground - waterL) * t;
    }
    if (r <= islandR - islandBeach) return top;
    if (r <= islandR) {
      const t = smooth01((r - (islandR - islandBeach)) / Math.max(islandBeach, 1e-12));
      return top + (waterL - top) * t;
    }
    const mid = (islandR + lakeR) * 0.5;
    const half = (lakeR - islandR) * 0.5;
    const tBed = 1 - smooth01(Math.abs(r - mid) / Math.max(half, 1e-12));
    return waterL + (bed - waterL) * tBed;
  }

  function wetDepthFromHeight(desc, height) {
    return Math.max(0, desc.waterLevel - height);
  }

  function gridAxis(desc) {
    const cells = integerCells(desc.halfExtent, desc.spacing);
    const count = cells + 1;
    return { cells, count, min: -desc.halfExtent, spacing: desc.spacing };
  }

  function coordAt(axis, i) {
    return axis.min + i * axis.spacing;
  }

  function createHeightGrid(descIn) {
    const desc = createDescriptor(descIn);
    const axis = gridAxis(desc);
    const heights = new Float64Array(axis.count * axis.count);
    let minH = Infinity;
    let maxH = -Infinity;
    for (let j = 0; j < axis.count; j++) {
      const z = coordAt(axis, j);
      for (let i = 0; i < axis.count; i++) {
        const x = coordAt(axis, i);
        const h = profileHeight(desc, x, z);
        if (!Number.isFinite(h)) throw new Error('EngineWaterBasin: nonfinite grid height');
        heights[j * axis.count + i] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    return {
      minX: axis.min,
      minZ: axis.min,
      spacing: axis.spacing,
      cells: axis.cells,
      count: axis.count,
      heights,
      heightMin: minH,
      heightMax: maxH,
      islandCenter: { x: desc.islandCenter.x, z: desc.islandCenter.z },
      waterLevel: desc.waterLevel,
      descriptor: desc,
    };
  }

  function heightAtIndex(grid, i, j) {
    const ii = Math.max(0, Math.min(grid.count - 1, i));
    const jj = Math.max(0, Math.min(grid.count - 1, j));
    return grid.heights[jj * grid.count + ii];
  }

  function cellAndLocal(grid, x, z) {
    const maxX = grid.minX + grid.cells * grid.spacing;
    const maxZ = grid.minZ + grid.cells * grid.spacing;
    if (!Number.isFinite(x) || !Number.isFinite(z)
      || x < grid.minX || x > maxX || z < grid.minZ || z > maxZ) {
      throw new RangeError('EngineWaterBasin: sample outside finite grid bounds');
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

  /**
   * Split: fu + fv <= 1 → (00, 10, 01); else (10, 11, 01).
   * Barycentric height matches generateMesh triangles.
   */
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

  function sampleHeight(grid, x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new Error('EngineWaterBasin: sample coordinates must be finite');
    }
    const { i, j, fu, fv } = cellAndLocal(grid, x, z);
    const h00 = heightAtIndex(grid, i, j);
    const h10 = heightAtIndex(grid, i + 1, j);
    const h01 = heightAtIndex(grid, i, j + 1);
    const h11 = heightAtIndex(grid, i + 1, j + 1);
    return interpolateCell(h00, h10, h01, h11, fu, fv);
  }

  function sampleWetDepth(grid, x, z) {
    return wetDepthFromHeight(grid.descriptor, sampleHeight(grid, x, z));
  }

  function triangleNormal(ax, ay, az, bx, by, bz, cx, cy, cz) {
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    return {
      x: e1y * e2z - e1z * e2y,
      y: e1z * e2x - e1x * e2z,
      z: e1x * e2y - e1y * e2x,
    };
  }

  function generateMesh(grid) {
    if (!grid || !grid.heights || !grid.descriptor) {
      throw new Error('EngineWaterBasin: generateMesh requires a height grid');
    }
    const n = grid.count;
    const cells = grid.cells;
    const vertCount = n * n;
    const triCount = cells * cells * 2;
    const positions = new Float64Array(vertCount * 3);
    const indices = new Uint32Array(triCount * 3);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let j = 0; j < n; j++) {
      const z = grid.minZ + j * grid.spacing;
      for (let i = 0; i < n; i++) {
        const x = grid.minX + i * grid.spacing;
        const y = grid.heights[j * n + i];
        const o = (j * n + i) * 3;
        positions[o] = x;
        positions[o + 1] = y;
        positions[o + 2] = z;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    let t = 0;
    let flipped = 0;
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        const i00 = j * n + i;
        const i10 = i00 + 1;
        const i01 = i00 + n;
        const i11 = i01 + 1;
        const pairs = [
          [i00, i10, i01],
          [i10, i11, i01],
        ];
        for (let p = 0; p < 2; p++) {
          let a = pairs[p][0];
          let b = pairs[p][1];
          let c = pairs[p][2];
          const nrm = triangleNormal(
            positions[a * 3],
            positions[a * 3 + 1],
            positions[a * 3 + 2],
            positions[b * 3],
            positions[b * 3 + 1],
            positions[b * 3 + 2],
            positions[c * 3],
            positions[c * 3 + 1],
            positions[c * 3 + 2]
          );
          if (nrm.y < 0) {
            const tmp = b;
            b = c;
            c = tmp;
            flipped += 1;
          }
          indices[t++] = a;
          indices[t++] = b;
          indices[t++] = c;
        }
      }
    }

    const half = grid.descriptor.halfExtent;
    return {
      positions,
      indices,
      vertexCount: vertCount,
      triangleCount: triCount,
      upwardFlipped: flipped,
      bounds: {
        min: { x: -half, y: minY, z: -half },
        max: { x: half, y: maxY, z: half },
      },
    };
  }

  function meshHeightAt(mesh, grid, x, z) {
    const { i, j, fu, fv } = cellAndLocal(grid, x, z);
    const n = grid.count;
    const i00 = j * n + i;
    const i10 = i00 + 1;
    const i01 = i00 + n;
    const i11 = i01 + 1;
    const y00 = mesh.positions[i00 * 3 + 1];
    const y10 = mesh.positions[i10 * 3 + 1];
    const y01 = mesh.positions[i01 * 3 + 1];
    const y11 = mesh.positions[i11 * 3 + 1];
    return interpolateCell(y00, y10, y01, y11, fu, fv);
  }

  function createBasin(partial) {
    const descriptor = createDescriptor(partial);
    const grid = createHeightGrid(descriptor);
    const mesh = generateMesh(grid);
    return {
      descriptor,
      grid,
      mesh,
      islandCenter: { ...descriptor.islandCenter },
      waterLevel: descriptor.waterLevel,
      bounds: mesh.bounds,
      sampleHeight: (x, z) => sampleHeight(grid, x, z),
      sampleWetDepth: (x, z) => sampleWetDepth(grid, x, z),
    };
  }

  const api = {
    DEFAULTS,
    MAX_CELLS,
    MAX_VERTICES,
    MAX_LOCAL_METERS,
    MAX_FRAME_ORIGIN_M,
    createDescriptor,
    validateDescriptor,
    createHeightGrid,
    createBasin,
    profileHeight,
    wetDepthFromHeight,
    sampleHeight,
    sampleWetDepth,
    generateMesh,
    meshHeightAt,
    heightAtIndex,
  };

  if (typeof window !== 'undefined') window.EngineWaterBasin = api;
})();
