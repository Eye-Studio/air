(function () {
  const constants = {
    MAX_SPHERES: 32,
    MAX_BOXES: 32,
    MAX_LINE_LIGHTS: 8,
    PLAYER_INDEX: 0,
    USE_WASM_BODY_PHYSICS: true,
  };

  function radialDistance(pos, center) {
    return Math.hypot(pos.x - center.x, pos.y - center.y, pos.z - center.z);
  }

  function getUpAt(pos, center) {
    const x = pos.x - center.x;
    const y = pos.y - center.y;
    const z = pos.z - center.z;
    const len = Math.max(1e-6, Math.hypot(x, y, z));
    return { x: x / len, y: y / len, z: z / len };
  }

  function projectToSurface(pos, center, radius) {
    const up = getUpAt(pos, center);
    return {
      x: center.x + up.x * radius,
      y: center.y + up.y * radius,
      z: center.z + up.z * radius,
    };
  }

  function placeAboveSurface(nearPoint, heightAboveSurface, center, radius) {
    const up = getUpAt(nearPoint, center);
    const dist = radius + heightAboveSurface;
    return {
      x: center.x + up.x * dist,
      y: center.y + up.y * dist,
      z: center.z + up.z * dist,
    };
  }

  function heightAboveSurface(pos, center, radius) {
    return radialDistance(pos, center) - radius;
  }

  function surfaceContactGap(pos, bodyOffsetFromSurface, center, radius) {
    return radialDistance(pos, center) - (radius + bodyOffsetFromSurface);
  }

  function intersectSphereJS(ro, rd, center, radius) {
    const ocx = ro.x - center.x;
    const ocy = ro.y - center.y;
    const ocz = ro.z - center.z;
    const a = rd.x * rd.x + rd.y * rd.y + rd.z * rd.z;
    const b = 2 * (ocx * rd.x + ocy * rd.y + ocz * rd.z);
    const c = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    const s = Math.sqrt(disc);
    let t = (-b - s) / (2 * a);
    if (t < 0) t = (-b + s) / (2 * a);
    return t > 0 ? t : -1;
  }

  function intersectPlaneJS(ro, rd, n, d) {
    const denom = rd.x * n.x + rd.y * n.y + rd.z * n.z;
    if (Math.abs(denom) < 1e-4) return -1;
    const dotRoN = ro.x * n.x + ro.y * n.y + ro.z * n.z;
    const t = -(dotRoN + d) / denom;
    return t > 0 ? t : -1;
  }

  function dot3(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function normalize3(v) {
    const len = Math.max(1e-6, Math.hypot(v.x, v.y, v.z));
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  function projectOnTangent(v, up) {
    const k = dot3(v, up);
    return normalize3({ x: v.x - up.x * k, y: v.y - up.y * k, z: v.z - up.z * k });
  }

  function cross3(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function clamp01(x) {
    return Math.max(0, Math.min(1, x));
  }

  function smoothstepJS(edge0, edge1, x) {
    const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
    return t * t * (3 - 2 * t);
  }

  function inverseSmoothstepJS(edge0, edge1, x) {
    return 1 - smoothstepJS(edge0, edge1, x);
  }

  function expApproach(current, target, speed, dt) {
    return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) * speed));
  }

  function cameraFocalMmFromFov(fovDeg) {
    const sensorHeightMm = 24.0;
    return (sensorHeightMm * 0.5) / Math.tan((Math.max(1, fovDeg) * Math.PI / 180) * 0.5);
  }

  function formatSpeed(value) {
    const abs = Math.abs(value);
    if (abs >= 1000) return `${value.toFixed(0)} m/s`;
    if (abs >= 10) return `${value.toFixed(1)} m/s`;
    return `${value.toFixed(2)} m/s`;
  }

  function formatDistance(value) {
    const abs = Math.abs(value);
    if (abs >= 1_000_000) return `${(value / 1000).toFixed(0)} km`;
    if (abs >= 10_000) return `${(value / 1000).toFixed(1)} km`;
    if (abs >= 1000) return `${(value / 1000).toFixed(2)} km`;
    if (abs >= 10) return `${value.toFixed(1)} m`;
    return `${value.toFixed(2)} m`;
  }

  function worldToLatLon(pos, center) {
    const up = getUpAt(pos, center);
    return {
      lat: Math.asin(Math.max(-1, Math.min(1, up.y))) * 180 / Math.PI,
      lon: Math.atan2(up.x, up.z) * 180 / Math.PI,
    };
  }

  function finiteCoordinate(value, label) {
    if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`);
    return value;
  }

  function normalizeLongitude(lon) {
    finiteCoordinate(lon, 'longitude');
    return ((lon % 360 + 540) % 360) - 180;
  }

  function validateGeodetic(geo) {
    finiteCoordinate(geo.lat, 'latitude');
    if (Math.abs(geo.lat) > 90) throw new RangeError('latitude must be within [-90, 90]');
    return { lat: geo.lat, lon: normalizeLongitude(geo.lon),
      height: finiteCoordinate(geo.height, 'height in metres') };
  }

  function geodeticReference(body) {
    for (const axis of ['x', 'y', 'z']) finiteCoordinate(body.center[axis], `center.${axis}`);
    const model = body.geodeticModel || 'sphere';
    if (model !== 'sphere' && model !== 'wgs84') throw new RangeError('unknown geodetic model');
    const a = model === 'wgs84' ? 6378137 : finiteCoordinate(body.radius, 'radius');
    if (a <= 0) throw new RangeError('radius must be positive');
    const f = model === 'wgs84' ? 1 / 298.257223563 : 0;
    return { a, b: a * (1 - f), e2: f * (2 - f), center: body.center };
  }

  // Air body-fixed axes: north +Y, Greenwich +Z, 90 degrees east +X.
  function latLonToWorld(coordinates, body) {
    const geo = validateGeodetic(coordinates);
    const { a, e2, center } = geodeticReference(body);
    const lat = geo.lat * Math.PI / 180;
    const lon = geo.lon * Math.PI / 180;
    const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    if (geo.height <= -a * (1 - e2)) throw new RangeError('height is outside the surface coordinate domain');
    const horizontal = (n + geo.height) * Math.cos(lat);
    return {
      x: finiteCoordinate(center.x + horizontal * Math.sin(lon), 'world.x'),
      y: finiteCoordinate(center.y + (n * (1 - e2) + geo.height) * Math.sin(lat), 'world.y'),
      z: finiteCoordinate(center.z + horizontal * Math.cos(lon), 'world.z'),
    };
  }

  function worldToGeodetic(pos, body) {
    const { a, b, e2, center } = geodeticReference(body);
    const x = finiteCoordinate(pos.x, 'position.x') - center.x;
    const y = finiteCoordinate(pos.y, 'position.y') - center.y;
    const z = finiteCoordinate(pos.z, 'position.z') - center.z;
    const p = Math.hypot(x, z);
    if (!Number.isFinite(p) || !Number.isFinite(y)) throw new RangeError('position overflow');
    if (Math.hypot(p, y) < a * 0.5) throw new RangeError('position is outside the surface coordinate domain');
    if (p < 1e-9) return { lat: Math.sign(y) * 90, lon: 0, height: Math.abs(y) - b };
    let lat = Math.atan2(y, p * (1 - e2));
    for (let i = 0; i < 12; i++) {
      const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
      const next = Math.atan2(y + e2 * n * Math.sin(lat), p);
      if (Math.abs(next - lat) < 1e-14) { lat = next; break; }
      lat = next;
    }
    const s = Math.sin(lat);
    const c = Math.cos(lat);
    const n = a / Math.sqrt(1 - e2 * s * s);
    // Normal projection avoids dividing by cos(latitude) near the poles.
    const height = p * c + y * s - n * (1 - e2 * s * s);
    return { lat: lat * 180 / Math.PI,
      lon: normalizeLongitude(Math.atan2(x, z) * 180 / Math.PI), height };
  }

  function gpsCoordinatesToGeodetic(coords) {
    const geo = validateGeodetic({ lat: coords.latitude, lon: coords.longitude,
      height: coords.altitude == null ? 0 : coords.altitude });
    // Missing GPS altitude is unknown, not sea level. Positioning requires a fallback.
    if (coords.altitude == null) geo.height = null;
    return geo;
  }

  // Residency hint only, not a terrain intersection or a physics contact.
  function surfaceViewInterest(position, forward, body, surfaceRayQuery) {
    const camera = worldToGeodetic(position, body);
    const fallback = { lat: camera.lat, lon: camera.lon,
      distance: Math.max(0, camera.height), target: 'camera' };
    const { a, b } = geodeticReference(body);
    const length = Math.hypot(forward.x, forward.y, forward.z);
    if (!(length > 0) || !Number.isFinite(length)) throw new RangeError('view direction must be finite and nonzero');
    if (surfaceRayQuery !== undefined && typeof surfaceRayQuery !== 'function') throw new TypeError('surface ray query must be a function');
    const local = { x: position.x - body.center.x, y: position.y - body.center.y,
      z: position.z - body.center.z };
    const direction = { x: forward.x / length, y: forward.y / length, z: forward.z / length };
    if (surfaceRayQuery) {
      const distance = surfaceRayQuery(local, direction);
      if (distance === null) return fallback;
      if (distance !== undefined) {
        if (!Number.isFinite(distance) || distance < 0) throw new RangeError('surface ray query distance');
        const hit = { x: local.x + direction.x * distance, y: local.y + direction.y * distance,
          z: local.z + direction.z * distance };
        const surface = worldToGeodetic(hit, { ...body, center: { x: 0, y: 0, z: 0 } });
        return { lat: surface.lat, lon: surface.lon, distance, target: 'surface' };
      }
    }
    if (camera.height <= 0) return fallback;
    const scaledOrigin = { x: local.x / a, y: local.y / b, z: local.z / a };
    const scaledDirection = { x: direction.x / a, y: direction.y / b, z: direction.z / a };
    const distance = intersectSphereJS(scaledOrigin, scaledDirection, { x: 0, y: 0, z: 0 }, 1);
    if (!(distance > 0) || !Number.isFinite(distance)) return fallback;
    // Keep the hit body-local: adding an astronomical world center loses detail.
    const hit = { x: local.x + direction.x * distance, y: local.y + direction.y * distance,
      z: local.z + direction.z * distance };
    const surface = worldToGeodetic(hit, { ...body, center: { x: 0, y: 0, z: 0 } });
    return { lat: surface.lat, lon: surface.lon, distance, target: 'surface' };
  }

  // Limited IO hint, NOT full visibility: only real near hits, never camera fallback.
  // Fifteen rays and a 4:1 slant-range window keep the horizon from evicting foreground detail.
  // The interest is the nearest accepted ray hit (slant metres), not datum height.
  function surfaceViewDetailInterest(position, basis, body, { fovDegrees, aspect, surfaceRayQuery }) {
    if (!Number.isFinite(fovDegrees) || fovDegrees <= 0 || fovDegrees >= 179
      || !Number.isFinite(aspect) || aspect <= 0) throw new RangeError('view footprint projection');
    for (const name of ['forward', 'right', 'up']) {
      const v = basis[name];
      if (!v || !['x', 'y', 'z'].every(axis => Number.isFinite(v[axis]))
        || !(Math.hypot(v.x, v.y, v.z) > 0)) throw new RangeError('view footprint basis');
    }
    const determinant = dot3(normalize3(basis.forward),
      cross3(normalize3(basis.right), normalize3(basis.up)));
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-10) throw new RangeError('view footprint basis');
    const scale = .5 * Math.tan(fovDegrees * Math.PI / 360);
    const hits = [];
    for (const y of [-1, -.5, 0, .5, 1]) for (const x of [-1, 0, 1]) {
      const ray = {};
      for (const axis of ['x', 'y', 'z']) ray[axis] = basis.forward[axis]
        + x * aspect * scale * basis.right[axis] + y * scale * basis.up[axis];
      const point = surfaceViewInterest(position, ray, body, surfaceRayQuery);
      if (point.target === 'surface' && point.distance <= 20000) hits.push({ ...point, x, y });
    }
    if (!hits.length) return null;
    const center = hits.reduce((a, b) => a.distance <= b.distance ? a : b);
    const nearHits = hits.filter(point => point.distance <= center.distance * 4);
    // A line or a single contact does not define a geographic area. Do not pad it.
    const a = nearHits[0], b = nearHits[1];
    if (!b || !nearHits.some(c => (b.x - a.x) * (c.y - a.y) !== (b.y - a.y) * (c.x - a.x))) return null;
    let latMin = Infinity, latMax = -Infinity, lonMin = Infinity, lonMax = -Infinity;
    for (const point of nearHits) {
      const lon = center.lon + normalizeLongitude(point.lon - center.lon);
      latMin = Math.min(latMin, point.lat); latMax = Math.max(latMax, point.lat);
      lonMin = Math.min(lonMin, lon); lonMax = Math.max(lonMax, lon);
    }
    return latMin < latMax && lonMin < lonMax && lonMax - lonMin < 180
      ? { bounds: { latMin, latMax, lonMin, lonMax },
        interest: { lat: center.lat, lon: center.lon, distance: center.distance, target: 'surface' } } : null;
  }

  function surfaceViewFootprint(position, basis, body, options) {
    return surfaceViewDetailInterest(position, basis, body, options)?.bounds ?? null;
  }

  // Image residency is IO planning, not a render/physics query. Bound its CPU
  // ray work independently of display FPS; large changes never wait for a tick.
  function createSurfaceViewDetailSampler({ intervalMs = 100 } = {}) {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0 || intervalMs > 1000) throw new RangeError('view sampling interval');
    let previous = null, requests = 0, queries = 0;
    return {
      sample(position, basis, body, options) {
        const { timeMs, fovDegrees, aspect, surfaceRayQuery } = options;
        if (!Number.isFinite(timeMs) || !Number.isFinite(fovDegrees) || fovDegrees <= 0 || fovDegrees >= 179
          || !Number.isFinite(aspect) || aspect <= 0) throw new RangeError('view sampling projection/time');
        if (surfaceRayQuery !== undefined && typeof surfaceRayQuery !== 'function') throw new TypeError('surface ray query must be a function');
        const vectors = [position, basis.forward, basis.right, basis.up, body.center];
        if (vectors.some(v => !v || !['x', 'y', 'z'].every(axis => Number.isFinite(v[axis])))) throw new RangeError('view sampling vectors');
        const lengths = [];
        const directions = [basis.forward, basis.right, basis.up].map(v => {
          const length = Math.hypot(v.x, v.y, v.z);
          if (!(length > 0) || !Number.isFinite(length)) throw new RangeError('view footprint basis');
          lengths.push(length);
          return { x: v.x / length, y: v.y / length, z: v.z / length };
        });
        if (Math.abs(dot3(directions[0], cross3(directions[1], directions[2]))) < 1e-10) throw new RangeError('view footprint basis');
        const { a, b } = geodeticReference(body);
        const identity = [body.center.x, body.center.y, body.center.z, a, b, fovDegrees, aspect];
        requests++;
        const jump = previous && Math.hypot(position.x - previous.position.x, position.y - previous.position.y,
          position.z - previous.position.z) > Math.max(1, (previous.value?.interest.distance ?? 0) * .1);
        const turn = previous && directions.some((v, i) => dot3(v, previous.directions[i]) < .99);
        // Rotation roundoff must not turn a 100ms IO hint into per-frame ray work.
        const rescaled = previous && lengths.some((value, i) =>
          Math.abs(value - previous.lengths[i]) > 1e-12 * Math.max(value, previous.lengths[i]));
        const invalid = !previous || previous.query !== surfaceRayQuery || identity.some((value, i) => value !== previous.identity[i])
          || timeMs < previous.timeMs || timeMs - previous.timeMs >= intervalMs || jump || turn || rescaled;
        if (invalid) {
          queries++;
          const result = surfaceViewDetailInterest(position, basis, body, { fovDegrees, aspect, surfaceRayQuery });
          const value = result === null ? null : Object.freeze({ bounds: Object.freeze({ ...result.bounds }), interest: Object.freeze({ ...result.interest }) });
          previous = { position: { ...position }, directions, lengths, identity, query: surfaceRayQuery, timeMs, value };
        }
        return previous.value;
      },
      reset() { previous = null; },
      stats() { return { requests, queries, reused: requests - queries, intervalMs }; },
    };
  }

  function geographicFrame(coordinates, body) {
    const geo = validateGeodetic(coordinates);
    const lat = geo.lat * Math.PI / 180;
    const lon = geo.lon * Math.PI / 180;
    return {
      origin: latLonToWorld(geo, body),
      east: { x: Math.cos(lon), y: 0, z: -Math.sin(lon) },
      north: { x: -Math.sin(lat) * Math.sin(lon), y: Math.cos(lat), z: -Math.sin(lat) * Math.cos(lon) },
      up: { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon) },
    };
  }

  function worldToENU(pos, frame) {
    const delta = {};
    for (const axis of ['x', 'y', 'z']) {
      delta[axis] = finiteCoordinate(pos[axis], `position.${axis}`) - frame.origin[axis];
    }
    return { east: dot3(delta, frame.east), north: dot3(delta, frame.north), up: dot3(delta, frame.up) };
  }

  function latLonToTile(lat, lon, zoom) {
    validateGeodetic({ lat, lon, height: 0 });
    if (!Number.isInteger(zoom) || zoom < 0 || zoom > 30) throw new RangeError('zoom must be an integer within [0, 30]');
    lon = normalizeLongitude(lon);
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const n = 2 ** zoom;
    const x = Math.floor(((lon + 180) / 360) * n);
    const latRad = clampedLat * Math.PI / 180;
    const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * n * 0.5);
    return {
      x: Math.max(0, Math.min(n - 1, x)),
      y: Math.max(0, Math.min(n - 1, y)),
      z: zoom,
    };
  }

  window.EngineWorld = {
    constants,
    radialDistance,
    getUpAt,
    projectToSurface,
    placeAboveSurface,
    heightAboveSurface,
    surfaceContactGap,
    intersectSphereJS,
    intersectPlaneJS,
    dot3,
    normalize3,
    projectOnTangent,
    cross3,
    clamp01,
    smoothstepJS,
    inverseSmoothstepJS,
    expApproach,
    cameraFocalMmFromFov,
    formatSpeed,
    formatDistance,
    worldToLatLon,
    normalizeLongitude,
    latLonToWorld,
    worldToGeodetic,
    surfaceViewInterest,
    surfaceViewDetailInterest,
    createSurfaceViewDetailSampler,
    surfaceViewFootprint,
    gpsCoordinatesToGeodetic,
    geographicFrame,
    worldToENU,
    latLonToTile,
  };
})();
