(function () {
  /**
   * Body-fixed cube-sphere terrain cell addressing only.
   * No geometry, IO, camera, or world-center dependence.
   * Air axes: +X 90E, +Y north, +Z Greenwich.
   */
  const MAX_LEVEL = 30;
  const DEG = 180 / Math.PI;

  function fail(message) {
    throw new RangeError(message);
  }

  function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail(`${label} must be a finite number`);
    }
    return value;
  }

  function normalizeLongitude(lon) {
    finiteNumber(lon, 'longitude');
    // Reduce before offset so large finite longitudes cannot overflow.
    return ((lon % 360 + 540) % 360) - 180;
  }

  function validateLatLon(lat, lon) {
    finiteNumber(lat, 'latitude');
    if (lat < -90 || lat > 90) fail('latitude must be within [-90, 90]');
    return { lat, lon: normalizeLongitude(lon) };
  }

  function validateOptions(options) {
    if (!options || typeof options !== 'object') fail('options required');
    const radius = finiteNumber(options.radius, 'radius');
    const cellMeters = finiteNumber(options.cellMeters, 'cellMeters');
    if (!(radius > 0)) fail('radius must be positive');
    if (!(cellMeters > 0)) fail('cellMeters must be positive');
    return { radius, cellMeters };
  }

  function computeLevel(radius, cellMeters) {
    const ratio = (2 * radius) / cellMeters;
    const level = Math.max(0, Math.ceil(Math.log2(ratio)));
    if (!Number.isFinite(level) || level > MAX_LEVEL) {
      fail('terrain cell level exceeds 30');
    }
    // level is in 0..30; safe as an integer Number (not a cell index).
    return Math.trunc(level);
  }

  /** Grid size as Number; never bitwise-truncate large cell indices. */
  function gridSize(level) {
    return 2 ** level;
  }

  function directionFromLatLon(lat, lon) {
    if (lat === 90) return { x: 0, y: 1, z: 0 };
    if (lat === -90) return { x: 0, y: -1, z: 0 };
    const latRad = lat * Math.PI / 180;
    const lonRad = lon * Math.PI / 180;
    const c = Math.cos(latRad);
    return {
      x: c * Math.sin(lonRad),
      y: Math.sin(latRad),
      z: c * Math.cos(lonRad),
    };
  }

  function selectFace(dir) {
    const ax = Math.abs(dir.x);
    const ay = Math.abs(dir.y);
    const az = Math.abs(dir.z);
    // Dominant axis; exact ties prefer X then Y then Z.
    if (ax >= ay && ax >= az) return dir.x >= 0 ? 'px' : 'nx';
    if (ay >= az) return dir.y >= 0 ? 'py' : 'ny';
    return dir.z >= 0 ? 'pz' : 'nz';
  }

  function faceUV(face, dir) {
    const ax = Math.abs(dir.x);
    const ay = Math.abs(dir.y);
    const az = Math.abs(dir.z);
    switch (face) {
      case 'px': return { u: -dir.z / ax, v: dir.y / ax };
      case 'nx': return { u: dir.z / ax, v: dir.y / ax };
      case 'py': return { u: dir.x / ay, v: -dir.z / ay };
      case 'ny': return { u: dir.x / ay, v: dir.z / ay };
      case 'pz': return { u: dir.x / az, v: dir.y / az };
      case 'nz': return { u: -dir.x / az, v: dir.y / az };
      default: fail('unknown face');
    }
  }

  function quantize(u, N) {
    const i = Math.floor((u + 1) * 0.5 * N);
    if (i <= 0) return 0;
    if (i >= N) return N - 1;
    return i;
  }

  function cubeDirection(face, u, v) {
    switch (face) {
      case 'px': return { x: 1, y: v, z: -u };
      case 'nx': return { x: -1, y: v, z: u };
      case 'py': return { x: u, y: 1, z: -v };
      case 'ny': return { x: u, y: -1, z: v };
      case 'pz': return { x: u, y: v, z: 1 };
      case 'nz': return { x: -u, y: v, z: -1 };
      default: fail('unknown face');
    }
  }

  function normalize3(v) {
    const len = Math.hypot(v.x, v.y, v.z);
    if (!(len > 0) || !Number.isFinite(len)) fail('direction overflow');
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  function latLonFromDirection(dir) {
    const n = normalize3(dir);
    const horizontal = Math.hypot(n.x, n.z);
    if (horizontal < 1e-15) {
      return { lat: n.y >= 0 ? 90 : -90, lon: 0 };
    }
    return {
      lat: Math.asin(Math.max(-1, Math.min(1, n.y))) * DEG,
      lon: normalizeLongitude(Math.atan2(n.x, n.z) * DEG),
    };
  }

  function cellCenterUV(index, N) {
    return ((index + 0.5) / N) * 2 - 1;
  }

  function at(lat, lon, options) {
    const geo = validateLatLon(lat, lon);
    const { radius, cellMeters } = validateOptions(options);
    const level = computeLevel(radius, cellMeters);
    const N = gridSize(level);
    const dir = directionFromLatLon(geo.lat, geo.lon);
    const face = selectFace(dir);
    const { u, v } = faceUV(face, dir);
    const x = quantize(u, N);
    const y = quantize(v, N);
    const center = cubeDirection(face, cellCenterUV(x, N), cellCenterUV(y, N));
    const anchor = latLonFromDirection(center);
    return Object.freeze({
      key: `terrain-cell/${level}/${face}/${x}/${y}`,
      face,
      level,
      x,
      y,
      anchor: Object.freeze({ lat: anchor.lat, lon: anchor.lon }),
    });
  }

  window.EngineTerrainCell = Object.freeze({ at });
})();
