(function () {
  /**
   * Shared Terrarium height decode + geographic local terrain patch meshing.
   * Numeric-only CPU source (browser / Node vm). No DOM, network, Jolt, or GPU.
   *
   * Axes for local patches: x=east, y=up, z=south (right-handed).
   * Vertical policy: DEM metres are labelled orthometric/mixed Terrarium input and
   * applied as authored radial offsets on the existing spherical body — NOT GPS
   * ellipsoidal height, and this module does not switch the body to WGS84.
   */
  const TILE_SIZE = 256;
  const MERCATOR_MAX_LAT = 85.05112878;
  const MAX_CELLS = 512;
  const MAX_VERTICES = (MAX_CELLS + 1) * (MAX_CELLS + 1);
  const MAX_LOCAL_METERS = 4096;

  const VERTICAL_DATUM = Object.freeze({
    input: 'terrarium-orthometric-mixed',
    inputNote:
      'Terrarium PNG heights are orthometric/mixed open DEM composites (metre), not GPS ellipsoid height',
    application: 'authored-sphere-radial-offset',
    applicationNote:
      'Heights are applied as radial offsets on the existing spherical body model; geodeticModel stays sphere',
    algorithm: 'terrarium-decode-v1+(R*256+G+B/256)-32768',
  });

  const EGM2008_VERTICAL_DATUM = Object.freeze({
    input: 'egm2008-orthometric',
    inputNote:
      'EGM2008 / EPSG:3855 orthometric elevations (metre), not GPS ellipsoid height',
    application: 'authored-sphere-radial-offset',
    applicationNote:
      'Heights are applied as radial offsets on the existing spherical body model; geodeticModel stays sphere',
    algorithm: 'egm2008-orthometric-metres',
  });

  const SUPPORTED_DATUM_INPUTS = Object.freeze([
    'terrarium-orthometric-mixed',
    'egm2008-orthometric',
  ]);

  function snapshotVerticalDatum(raw) {
    if (raw == null) return VERTICAL_DATUM;
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new RangeError('EngineTerrainHeightGrid: verticalDatum object required');
    }
    const input = raw.input;
    const application = raw.application;
    if (input !== 'terrarium-orthometric-mixed' && input !== 'egm2008-orthometric') {
      throw new RangeError('EngineTerrainHeightGrid: unexpected vertical datum input');
    }
    if (application !== 'authored-sphere-radial-offset') {
      throw new RangeError('EngineTerrainHeightGrid: unexpected vertical datum application');
    }
    const snap = { input, application };
    if (raw.inputNote != null) snap.inputNote = String(raw.inputNote);
    if (raw.applicationNote != null) snap.applicationNote = String(raw.applicationNote);
    if (raw.algorithm != null) snap.algorithm = String(raw.algorithm);
    return Object.freeze(snap);
  }

  function finiteNumber(value, label) {
    const n = value;
    if (!Number.isFinite(n)) throw new RangeError(`EngineTerrainHeightGrid: ${label} must be finite`);
    return n;
  }

  function requireWorld(world) {
    if (!world || typeof world.latLonToWorld !== 'function'
      || typeof world.geographicFrame !== 'function'
      || typeof world.worldToGeodetic !== 'function'
      || typeof world.worldToENU !== 'function'
      || typeof world.normalizeLongitude !== 'function') {
      throw new Error('EngineTerrainHeightGrid: EngineWorld geographic API required');
    }
    return world;
  }

  function normalizeLongitude(lon, world) {
    finiteNumber(lon, 'longitude');
    return world ? world.normalizeLongitude(lon) : ((((+lon) % 360) + 540) % 360) - 180;
  }

  function validateGeographicLat(lat) {
    const L = finiteNumber(lat, 'latitude');
    if (Math.abs(L) > 90) throw new RangeError('EngineTerrainHeightGrid: latitude must be within [-90, 90]');
    return L;
  }

  function validateMercatorLat(lat) {
    const L = validateGeographicLat(lat);
    if (Math.abs(L) > MERCATOR_MAX_LAT) {
      throw new RangeError(
        `EngineTerrainHeightGrid: latitude ${L} exceeds Web Mercator limit ±${MERCATOR_MAX_LAT} (no polar extrapolation)`
      );
    }
    return L;
  }

  function validatePatchLat(lat, allowPoles) {
    return allowPoles ? validateGeographicLat(lat) : validateMercatorLat(lat);
  }

  /** Terrarium: elevation_m = (R*256 + G + B/256) - 32768. Numeric bytes only; no gamma. */
  function decodeTerrariumPixel(r, g, b) {
    const R = finiteNumber(r, 'R');
    const G = finiteNumber(g, 'G');
    const B = finiteNumber(b, 'B');
    if (![R, G, B].every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
      throw new RangeError('EngineTerrainHeightGrid: Terrarium channels must be 0..255');
    }
    return (R * 256 + G + B / 256) - 32768;
  }

  /**
   * Decode 256x256 RGB/RGBA8 packed pixel bytes into Float64 metre heights.
   * @param {ArrayLike<number>} bytes length width*height*channels
   */
  function decodeTerrariumHeights(bytes, width = TILE_SIZE, height = TILE_SIZE, channels = 3) {
    const w = finiteNumber(width, 'width');
    const h = finiteNumber(height, 'height');
    const ch = finiteNumber(channels, 'channels');
    if (w !== TILE_SIZE || h !== TILE_SIZE) {
      throw new RangeError(`EngineTerrainHeightGrid: expected ${TILE_SIZE}x${TILE_SIZE}, got ${w}x${h}`);
    }
    if (ch !== 3 && ch !== 4) {
      throw new RangeError('EngineTerrainHeightGrid: channels must be 3 (RGB) or 4 (RGBA)');
    }
    if (!bytes || bytes.length < w * h * ch) {
      throw new RangeError('EngineTerrainHeightGrid: pixel buffer too short');
    }
    const out = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const o = i * ch;
      out[i] = decodeTerrariumPixel(bytes[o], bytes[o + 1], bytes[o + 2]);
    }
    return out;
  }

  function mercatorX(lon, world) {
    return (normalizeLongitude(lon, world) + 180) / 360;
  }

  function mercatorY(lat) {
    const L = validateMercatorLat(lat);
    const s = Math.sin(L * Math.PI / 180);
    // Clamp for numerical safety inside Mercator domain.
    const t = Math.max(-0.999999999999, Math.min(0.999999999999, s));
    return 0.5 - Math.log((1 + t) / (1 - t)) / (4 * Math.PI);
  }

  /**
   * Continuous pixel coordinates using half-pixel centers.
   * Integer (px,py) is the sample at the center of that pixel.
   */
  function lonLatToContinuousPixel(lat, lon, zoom, world) {
    if (!Number.isInteger(zoom) || zoom < 0 || zoom > 30) {
      throw new RangeError('EngineTerrainHeightGrid: zoom must be an integer within [0, 30]');
    }
    validateMercatorLat(lat);
    const n = 2 ** zoom;
    const fx = mercatorX(lon, world) * n * TILE_SIZE - 0.5;
    const fy = mercatorY(lat) * n * TILE_SIZE - 0.5;
    return { fx, fy, n, zoom };
  }

  function pixelCenterLonLat(zoom, tileX, tileY, px, py, world) {
    if (!Number.isInteger(zoom) || zoom < 0 || zoom > 30) {
      throw new RangeError('EngineTerrainHeightGrid: zoom must be an integer within [0, 30]');
    }
    const n = 2 ** zoom;
    const tx = ((finiteNumber(tileX, 'tileX') % n) + n) % n;
    const ty = finiteNumber(tileY, 'tileY');
    if (ty < 0 || ty >= n) throw new RangeError('EngineTerrainHeightGrid: tileY out of range');
    const ix = finiteNumber(px, 'px');
    const iy = finiteNumber(py, 'py');
    if (ix < 0 || ix >= TILE_SIZE || iy < 0 || iy >= TILE_SIZE) {
      throw new RangeError('EngineTerrainHeightGrid: pixel indices must be inside tile');
    }
    const mx = (tx + (ix + 0.5) / TILE_SIZE) / n;
    const my = (ty + (iy + 0.5) / TILE_SIZE) / n;
    const lon = normalizeLongitude(mx * 360 - 180, world);
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180 / Math.PI;
    validateMercatorLat(lat);
    return { lat, lon };
  }

  /**
   * Resolve a global continuous pixel to tile + local pixel, wrapping longitude tiles.
   * Returns null when the Y sample is outside the Mercator tile pyramid (poles).
   */
  function resolvePixel(fx, fy, zoom) {
    const n = 2 ** zoom;
    const globalX = Math.floor(fx);
    const globalY = Math.floor(fy);
    if (globalY < 0 || globalY >= n * TILE_SIZE) return null;
    let wrappedX = globalX % (n * TILE_SIZE);
    if (wrappedX < 0) wrappedX += n * TILE_SIZE;
    const tileX = Math.floor(wrappedX / TILE_SIZE);
    const tileY = Math.floor(globalY / TILE_SIZE);
    return {
      tileX,
      tileY,
      px: wrappedX - tileX * TILE_SIZE,
      py: globalY - tileY * TILE_SIZE,
    };
  }

  /**
   * Bilinear geographic sample across tile pixel centers.
   * @param {(tileX:number,tileY:number,px:number,py:number)=>number} readPixel
   *   Must throw when the height sample is missing; must not invent 0.
   */
  function sampleHeightBilinear(lat, lon, zoom, readPixel, world) {
    if (typeof readPixel !== 'function') {
      throw new Error('EngineTerrainHeightGrid: readPixel callback required');
    }
    const { fx, fy } = lonLatToContinuousPixel(lat, lon, zoom, world);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const samples = [];
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const loc = resolvePixel(x0 + dx, y0 + dy, zoom);
      if (!loc) {
        throw new RangeError(
          'EngineTerrainHeightGrid: bilinear sample requires a pixel outside Web Mercator coverage'
        );
      }
      const h = readPixel(loc.tileX, loc.tileY, loc.px, loc.py);
      if (h == null || !Number.isFinite(h)) {
        throw new Error('EngineTerrainHeightGrid: missing height sample (refusing silent zero)');
      }
      samples.push(h);
    }
    const [h00, h10, h01, h11] = samples;
    return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
  }

  function integerCells(halfExtent, spacing) {
    const he = finiteNumber(halfExtent, 'halfExtent');
    const sp = finiteNumber(spacing, 'spacing');
    if (!(he > 0) || he > MAX_LOCAL_METERS) {
      throw new RangeError(`EngineTerrainHeightGrid: halfExtent must be in (0, ${MAX_LOCAL_METERS}]`);
    }
    if (!(sp > 0) || sp > he) {
      throw new RangeError('EngineTerrainHeightGrid: spacing must be in (0, halfExtent]');
    }
    const raw = (2 * he) / sp;
    const cells = Math.round(raw);
    if (Math.abs(raw - cells) > 1e-9) {
      throw new RangeError(
        `EngineTerrainHeightGrid: 2*halfExtent/spacing must be an integer cell count (got ${raw})`
      );
    }
    if (!Number.isInteger(cells) || cells < 1) {
      throw new RangeError(`EngineTerrainHeightGrid: cells must be >= 1, got ${cells}`);
    }
    if (cells > MAX_CELLS) {
      throw new RangeError(`EngineTerrainHeightGrid: cell count ${cells} exceeds budget ${MAX_CELLS}`);
    }
    const vertices = (cells + 1) * (cells + 1);
    if (vertices > MAX_VERTICES) {
      throw new RangeError(`EngineTerrainHeightGrid: vertex count ${vertices} exceeds budget`);
    }
    return cells;
  }

  function defaultSphereBody(body) {
    if (!body || !body.center || body.radius == null) {
      throw new Error('EngineTerrainHeightGrid: spherical body {center,radius} required');
    }
    for (const axis of ['x', 'y', 'z']) finiteNumber(body.center[axis], `center.${axis}`);
    const radius = finiteNumber(body.radius, 'radius');
    if (!(radius > 0)) throw new RangeError('EngineTerrainHeightGrid: radius must be positive');
    const model = body.geodeticModel || 'sphere';
    if (model !== 'sphere') {
      throw new Error(
        'EngineTerrainHeightGrid: refusing non-sphere geodeticModel (do not mutate body to WGS84 here)'
      );
    }
    return { center: { x: body.center.x, y: body.center.y, z: body.center.z }, radius, geodeticModel: 'sphere' };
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

  function normalize3(v) {
    const len = Math.hypot(v.x, v.y, v.z);
    if (!(len > 0) || !Number.isFinite(len)) {
      throw new Error('EngineTerrainHeightGrid: non-finite triangle normal');
    }
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  /** Diagonal split matching water-basin / collision mesh: fu+fv<=1 → (00,10,01). */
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

  function cellAndLocal(grid, x, z) {
    const maxX = grid.minX + grid.cells * grid.spacing;
    const maxZ = grid.minZ + grid.cells * grid.spacing;
    if (!Number.isFinite(x) || !Number.isFinite(z)
      || x < grid.minX || x > maxX || z < grid.minZ || z > maxZ) {
      throw new RangeError('EngineTerrainHeightGrid: sample outside finite grid bounds');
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

  function validateLattice(lattice, world, body, lat, lon, halfExtent) {
    if (!lattice || typeof lattice !== 'object') throw new RangeError('EngineTerrainHeightGrid: lattice object required');
    const anchorHeight = finiteNumber(lattice.anchorHeight, 'lattice.anchorHeight');
    if (!(body.radius + anchorHeight > 0)) throw new RangeError('EngineTerrainHeightGrid: lattice anchor radius must be positive');
    const offsetEast = finiteNumber(lattice.offsetEast, 'lattice.offsetEast');
    const offsetSouth = finiteNumber(lattice.offsetSouth, 'lattice.offsetSouth');
    if (Math.abs(offsetEast) + halfExtent > MAX_LOCAL_METERS
      || Math.abs(offsetSouth) + halfExtent > MAX_LOCAL_METERS) {
      throw new RangeError('EngineTerrainHeightGrid: lattice footprint exceeds regional meter budget');
    }
    const expected = world.geographicFrame({ lat, lon, height: anchorHeight }, body);
    const referenceFrame = {};
    const basisTolerance = 16 * Number.EPSILON;
    for (const name of ['origin', 'east', 'north', 'up']) {
      referenceFrame[name] = {};
      for (const axis of ['x', 'y', 'z']) {
        const value = finiteNumber(lattice.frame?.[name]?.[axis], `lattice.frame.${name}.${axis}`);
        // Origins need f64-scale tolerance, never the much looser f32 tolerance.
        const tolerance = name === 'origin'
          ? 4 * Number.EPSILON * Math.max(1, Math.abs(expected[name][axis])) : basisTolerance;
        if (Math.abs(value - expected[name][axis]) > tolerance) {
          throw new RangeError('EngineTerrainHeightGrid: lattice frame must equal reference geographic anchor frame');
        }
        referenceFrame[name][axis] = value;
      }
    }
    const vectors = ['east', 'north', 'up'];
    for (let i = 0; i < vectors.length; i++) {
      for (let j = i; j < vectors.length; j++) {
        const a = referenceFrame[vectors[i]];
        const b = referenceFrame[vectors[j]];
        const dot = a.x * b.x + a.y * b.y + a.z * b.z;
        if (Math.abs(dot - (i === j ? 1 : 0)) > 32 * Number.EPSILON) {
          throw new RangeError('EngineTerrainHeightGrid: lattice frame basis must be orthonormal');
        }
      }
    }
    return { anchorHeight, offsetEast, offsetSouth, referenceFrame,
      referenceAnchor: { lat, lon, height: anchorHeight },
      outputOrigin: 'laterally-shifted-reference-origin' };
  }

  /**
   * Build a geographic local patch.
   * @param sampleHeight (lat, lon) => metres; MUST throw on missing samples (never invent 0).
   * Optional lattice: {frame, anchorHeight, offsetEast, offsetSouth}. lat/lon identify
   * the shared reference anchor, NOT the laterally shifted patch center. Each
   * footprint stays within +/-4096m of that reference in east/south; Y is relative
   * to anchorHeight. Same lattice/grid coordinates produce identical DEM samples.
   * Lattice geographic sampling stays body-relative, avoiding astronomical
   * world-origin quantization in the height convergence loop.
   */
  function* geographicPatchSteps(opts) {
    const verticalDatum = snapshotVerticalDatum(opts && opts.verticalDatum);
    const allowPoles = verticalDatum.input === 'egm2008-orthometric';
    const world = requireWorld(opts && opts.world);
    const body = defaultSphereBody(opts.body);
    const lat0 = validatePatchLat(opts.lat, allowPoles);
    const lon0 = normalizeLongitude(opts.lon, world);
    const halfExtent = finiteNumber(opts.halfExtent, 'halfExtent');
    const spacing = finiteNumber(opts.spacing, 'spacing');
    const cells = integerCells(halfExtent, spacing);
    const lattice = opts.lattice === undefined ? null
      : validateLattice(opts.lattice, world, body, lat0, lon0, halfExtent);
    const anchorHeight = lattice ? lattice.anchorHeight : yield { lat: lat0, lon: lon0 };
    const anchorGeo = { lat: lat0, lon: lon0, height: anchorHeight };
    const referenceFrame = lattice ? lattice.referenceFrame : world.geographicFrame(anchorGeo, body);
    // DEM iteration is body-relative even for a single patch. Adding a 1e12
    // translation first can quantize samples and prevent convergence on slopes.
    const samplingBody = { ...body, center: { x: 0, y: 0, z: 0 } };
    const samplingOrigin = world.geographicFrame(anchorGeo, samplingBody).origin;
    const frame = lattice ? { ...referenceFrame, origin: {} } : referenceFrame;
    if (lattice) {
      for (const axis of ['x', 'y', 'z']) {
        frame.origin[axis] = referenceFrame.origin[axis] + lattice.offsetEast * referenceFrame.east[axis]
          - lattice.offsetSouth * referenceFrame.north[axis];
        finiteNumber(frame.origin[axis], `lattice output origin.${axis}`);
      }
    }
    const count = cells + 1;
    const heights = new Float64Array(count * count);
    const positions = new Float64Array(count * count * 3);
    const geos = new Array(count * count);
    let minY = Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let j = 0; j < count; j++) {
      const south = -halfExtent + j * spacing;
      const north = lattice ? -(south + lattice.offsetSouth) : -south;
      for (let i = 0; i < count; i++) {
        const east = -halfExtent + i * spacing;
        const globalEast = lattice ? east + lattice.offsetEast : east;
        // Intersect a fixed tangent-grid vertical with the sampled radial surface.
        // Radial reprojection would move x/z and break regular-grid collision queries.
        const horizontal2 = globalEast * globalEast + north * north;
        let y = 0;
        let geoApprox;
        let demH;
        let converged = false;
        for (let iteration = 0; iteration < 16; iteration++) {
          const point = {};
          for (const axis of ['x', 'y', 'z']) {
            // Always sample from the BASE anchor, not the shifted output origin:
            // regrouping f64 additions per patch can change DEM samples at seams.
            point[axis] = samplingOrigin[axis] + globalEast * referenceFrame.east[axis]
              + north * referenceFrame.north[axis] + y * referenceFrame.up[axis];
          }
          geoApprox = world.worldToGeodetic(point, samplingBody);
          validatePatchLat(geoApprox.lat, allowPoles);
          demH = yield { lat: geoApprox.lat, lon: geoApprox.lon };
          const r = body.radius + demH;
          if (!(r > 0) || r * r <= horizontal2) throw new RangeError('terrain radial surface does not intersect local vertical');
          const root = Math.sqrt(r * r - horizontal2);
          // Stable difference: sqrt(r*r-d*d)-R-anchorHeight, without cancellation.
          const next = demH - anchorHeight - horizontal2 / (r + root);
          if (Math.abs(next - y) < 1e-8) { y = next; converged = true; break; }
          y = next;
        }
        if (!converged) throw new Error('terrain vertical sampling did not converge');
        const x = east;
        const z = south;
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > MAX_LOCAL_METERS) {
          throw new RangeError('EngineTerrainHeightGrid: local vertex exceeds patch meter budget (no globe f32)');
        }
        const idx = j * count + i;
        // Grid stores local mesh up (y) so sampleHeight matches triangle mesh queries.
        heights[idx] = y;
        geos[idx] = { lat: geoApprox.lat, lon: geoApprox.lon, demHeight: demH };
        const o = idx * 3;
        positions[o] = x;
        positions[o + 1] = y;
        positions[o + 2] = z;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }

    const triCount = cells * cells * 2;
    const indices = new Uint32Array(triCount * 3);
    const normals = new Float32Array(count * count * 3);
    let t = 0;
    let flipped = 0;
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        const i00 = j * count + i;
        const i10 = i00 + 1;
        const i01 = i00 + count;
        const i11 = i01 + 1;
        const pairs = [
          [i00, i10, i01],
          [i10, i11, i01],
        ];
        for (let p = 0; p < 2; p++) {
          let a = pairs[p][0];
          let b = pairs[p][1];
          let c = pairs[p][2];
          let nrm = triangleNormal(
            positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
            positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
            positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]
          );
          // Outward / upward winding in local east-up-south frame.
          if (nrm.y < 0) {
            const tmp = b;
            b = c;
            c = tmp;
            flipped += 1;
            nrm = triangleNormal(
              positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2],
              positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2],
              positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]
            );
          }
          const unit = normalize3(nrm);
          for (const vi of [a, b, c]) {
            normals[vi * 3] += unit.x;
            normals[vi * 3 + 1] += unit.y;
            normals[vi * 3 + 2] += unit.z;
          }
          indices[t++] = a;
          indices[t++] = b;
          indices[t++] = c;
        }
      }
      yield null;
    }
    for (let v = 0; v < count * count; v++) {
      const nx = normals[v * 3];
      const ny = normals[v * 3 + 1];
      const nz = normals[v * 3 + 2];
      const len = Math.hypot(nx, ny, nz);
      if (!(len > 0) || !Number.isFinite(len)) {
        throw new Error('EngineTerrainHeightGrid: non-finite vertex normal');
      }
      normals[v * 3] = nx / len;
      normals[v * 3 + 1] = ny / len;
      normals[v * 3 + 2] = nz / len;
      if ((v + 1) % 1024 === 0) yield null;
    }

    const grid = {
      minX: -halfExtent,
      minZ: -halfExtent,
      spacing,
      cells,
      count,
      heights,
      geos,
    };

    const mesh = {
      positions,
      normals,
      indices,
      vertexCount: count * count,
      triangleCount: triCount,
      upwardFlipped: flipped,
      bounds: {
        min: { x: minX, y: minY, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ },
      },
    };

    function sampleHeightLocal(x, z) {
      const { i, j, fu, fv } = cellAndLocal(grid, x, z);
      const h00 = heights[j * count + i];
      const h10 = heights[j * count + i + 1];
      const h01 = heights[(j + 1) * count + i];
      const h11 = heights[(j + 1) * count + i + 1];
      return interpolateCell(h00, h10, h01, h11, fu, fv);
    }

    /** Exact triangle Y interpolation from mesh positions (same split as indices). */
    function sampleMeshHeight(x, z) {
      const { i, j, fu, fv } = cellAndLocal(grid, x, z);
      const i00 = j * count + i;
      const i10 = i00 + 1;
      const i01 = i00 + count;
      const i11 = i01 + 1;
      const y00 = positions[i00 * 3 + 1];
      const y10 = positions[i10 * 3 + 1];
      const y01 = positions[i01 * 3 + 1];
      const y11 = positions[i11 * 3 + 1];
      return interpolateCell(y00, y10, y01, y11, fu, fv);
    }

    return {
      descriptor: {
        lat: lat0,
        lon: lon0,
        halfExtent,
        spacing,
        cells,
        anchorHeight,
        verticalDatum,
        body,
        ...(lattice ? { lattice } : {}),
      },
      frame: {
        origin: frame.origin,
        east: frame.east,
        north: frame.north,
        up: frame.up,
        axes: { x: 'east', y: 'up', z: 'south' },
      },
      grid,
      mesh,
      sampleHeight: sampleHeightLocal,
      sampleMeshHeight,
      verticalDatum,
    };
  }

  function requireHeight(height) {
    if (typeof height !== 'number' || !Number.isFinite(height)) {
      throw new Error('EngineTerrainHeightGrid: missing height sample (refusing silent zero)');
    }
    return height;
  }

  function createGeographicPatch(opts) {
    if (typeof opts?.sampleHeight !== 'function') throw new Error('EngineTerrainHeightGrid: sampleHeight callback required');
    const steps = geographicPatchSteps(opts);
    let step = steps.next();
    while (!step.done) {
      step = step.value === null ? steps.next()
        : steps.next(requireHeight(opts.sampleHeight(step.value.lat, step.value.lon)));
    }
    return step.value;
  }

  async function createGeographicPatchAsync(opts) {
    if (typeof opts?.sampleHeight !== 'function') throw new Error('EngineTerrainHeightGrid: sampleHeight callback required');
    const check = () => { if (opts.signal?.aborted) throw opts.signal.reason || new Error('terrain build aborted'); };
    let nextTaskYield = 0;
    const yieldControl = opts.yieldControl || (async () => {
      const now = () => globalThis.performance?.now?.() ?? Date.now();
      if (now() < nextTaskYield) return;
      // Dense meshes must yield by CPU budget, not pay an OS timer for every
      // tiny row/batch. The first task yield still admits queued cancellation.
      if (typeof globalThis.scheduler?.yield === 'function') await globalThis.scheduler.yield();
      else await new Promise(resolve => setTimeout(resolve, 0));
      nextTaskYield = now() + 4;
    });
    const wait = async (promise) => {
      if (!opts.signal) return await promise;
      let onAbort;
      const abort = new Promise((_, reject) => { onAbort = () => reject(opts.signal.reason || new Error('terrain build aborted')); });
      opts.signal.addEventListener('abort', onAbort, { once: true });
      if (opts.signal.aborted) onAbort();
      try { return await Promise.race([promise, abort]); }
      finally { opts.signal.removeEventListener('abort', onAbort); }
    };
    const steps = geographicPatchSteps(opts);
    check();
    let step;
    let samples = 0;
    try {
      step = steps.next();
      while (!step.done) {
        check();
        if (step.value === null) {
          await wait(yieldControl());
          check();
          step = steps.next();
          continue;
        }
        const height = await wait(opts.sampleHeight(step.value.lat, step.value.lon, opts.signal));
        check();
        step = steps.next(requireHeight(height));
        if (++samples % 256 === 0) {
          await wait(yieldControl());
          check();
        }
      }
      return step.value;
    } finally { steps.return(); }
  }

  /**
   * Pack little-endian binary: f64 positions | f32 normals | u32 indices.
   * Compatible consumers take mesh.positions + mesh.indices shaped like water-terrain.
   */
  function encodeMeshBinary(mesh) {
    if (!mesh || !mesh.positions || !mesh.normals || !mesh.indices) {
      throw new Error('EngineTerrainHeightGrid: mesh positions/normals/indices required');
    }
    const pos = mesh.positions;
    const nrm = mesh.normals;
    const idx = mesh.indices;
    const posBytes = pos.length * 8;
    const nrmBytes = nrm.length * 4;
    const idxBytes = idx.length * 4;
    const buf = new ArrayBuffer(posBytes + nrmBytes + idxBytes);
    const view = new DataView(buf);
    let o = 0;
    for (let i = 0; i < pos.length; i++, o += 8) view.setFloat64(o, pos[i], true);
    for (let i = 0; i < nrm.length; i++, o += 4) view.setFloat32(o, nrm[i], true);
    for (let i = 0; i < idx.length; i++, o += 4) view.setUint32(o, idx[i], true);
    return {
      buffer: buf,
      layout: {
        endian: 'little',
        positions: { type: 'float64', count: pos.length, byteOffset: 0, byteLength: posBytes },
        normals: { type: 'float32', count: nrm.length, byteOffset: posBytes, byteLength: nrmBytes },
        indices: { type: 'uint32', count: idx.length, byteOffset: posBytes + nrmBytes, byteLength: idxBytes },
      },
    };
  }

  function decodeMeshBinary(buffer, layout) {
    const typed = ArrayBuffer.isView(buffer);
    const view = typed ? new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new DataView(buffer);
    if (layout?.endian !== 'little') throw new RangeError('unsupported mesh byte order');
    let end = 0;
    for (const [name, width, max, type] of [
      ['positions', 8, MAX_VERTICES * 3, 'float64'],
      ['normals', 4, MAX_VERTICES * 3, 'float32'],
      ['indices', 4, MAX_CELLS * MAX_CELLS * 6, 'uint32'],
    ]) {
      const section = layout[name];
      if (!section || section.type !== type || !Number.isSafeInteger(section.count)
        || section.count < 3 || section.count > max || section.count % 3 !== 0
        || section.byteOffset !== end || section.byteLength !== section.count * width
        || end + section.byteLength > view.byteLength) throw new RangeError('invalid bounded mesh layout');
      end += section.byteLength;
    }
    if (layout.positions.count !== layout.normals.count || end !== view.byteLength) throw new RangeError('inconsistent mesh sections');
    const positions = new Float64Array(layout.positions.count);
    const normals = new Float32Array(layout.normals.count);
    const indices = new Uint32Array(layout.indices.count);
    let o = layout.positions.byteOffset;
    for (let i = 0; i < positions.length; i++, o += 8) positions[i] = view.getFloat64(o, true);
    o = layout.normals.byteOffset;
    for (let i = 0; i < normals.length; i++, o += 4) normals[i] = view.getFloat32(o, true);
    o = layout.indices.byteOffset;
    for (let i = 0; i < indices.length; i++, o += 4) indices[i] = view.getUint32(o, true);
    return { positions, normals, indices };
  }

  const api = {
    TILE_SIZE,
    MERCATOR_MAX_LAT,
    MAX_CELLS,
    MAX_VERTICES,
    MAX_LOCAL_METERS,
    VERTICAL_DATUM,
    EGM2008_VERTICAL_DATUM,
    SUPPORTED_DATUM_INPUTS,
    decodeTerrariumPixel,
    decodeTerrariumHeights,
    mercatorX,
    mercatorY,
    lonLatToContinuousPixel,
    pixelCenterLonLat,
    resolvePixel,
    sampleHeightBilinear,
    integerCells,
    interpolateCell,
    createGeographicPatch,
    createGeographicPatchAsync,
    encodeMeshBinary,
    decodeMeshBinary,
  };

  if (typeof window !== 'undefined') window.EngineTerrainHeightGrid = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
