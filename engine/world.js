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

  function latLonToTile(lat, lon, zoom) {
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
    latLonToTile,
  };
})();
