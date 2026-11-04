const AXES = ['x', 'y', 'z'];
const SPHERE_MODEL = 'spherical-body-fixed-f64-v1';
const PROJECTION_MODEL = 'perspective-displacement-f64-v1';
const privatePatches = new WeakMap();
const finite = n => typeof n === 'number' && Number.isFinite(n);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

function vector(v) {
  if (!v || !AXES.every(axis => finite(v[axis]))) throw TypeError('Finite metre vector required');
}

function key(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw TypeError('LOD identity required');
}

function sourceIdentity(value) {
  key(value?.sourceKey);
  if (typeof value?.generation !== 'string' || !/^[a-f\d]{64}$/i.test(value.generation)) {
    throw TypeError('LOD generation must be a SHA-256 identity');
  }
}

function validateBounds(bounds) {
  key(bounds?.frameId);
  sourceIdentity(bounds);
  vector(bounds.min); vector(bounds.max);
  if (bounds.model !== SPHERE_MODEL || AXES.some(axis => bounds.min[axis] > bounds.max[axis])) {
    throw RangeError('Invalid spherical AABB');
  }
}

function cameraBasis(camera) {
  key(camera?.frameId);
  for (const name of ['position', 'right', 'up', 'forward']) vector(camera[name]);
  if (![camera.width, camera.height].every(n => Number.isInteger(n) && n >= 1 && n <= 16384)
    || !finite(camera.fovYDeg) || camera.fovYDeg <= 0 || camera.fovYDeg >= 179
    || !finite(camera.near) || camera.near <= 0) throw RangeError('Invalid LOD projection configuration');
  const basis = [camera.right, camera.up, camera.forward];
  const gram = basis.map(a => basis.map(b => dot(a, b)));
  if (gram.some((row, i) => row.some((value, j) => !finite(value) || Math.abs(value - +(i === j)) > 1e-5))) {
    throw RangeError('LOD camera basis must be near orthonormal');
  }
  return { basis, normBound: Math.sqrt(Math.max(...gram.map(row => row.reduce((sum, v) => sum + Math.abs(v), 0)))) };
}

const perspective = camera => camera.projectionModel === undefined
  || ['perspective', 'perspective-symmetric-v1'].includes(camera.projectionModel);

function product(a, b) {
  const p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return [Math.min(...p), Math.max(...p)];
}

function trigRange(start, end, cosine) {
  const fn = cosine ? Math.cos : Math.sin;
  const values = [fn(start), fn(end)];
  const quarter = Math.PI / 2;
  const cardinal = cosine ? [1, 0, -1, 0] : [0, 1, 0, -1];
  for (let i = Math.ceil(start / quarter); i <= Math.floor(end / quarter); i++) {
    values.push(cardinal[((i % 4) + 4) % 4]);
  }
  return [Math.min(...values), Math.max(...values)];
}

function linearTrigRange(sine, cosine, start, end) {
  const evaluate = angle => sine * Math.sin(angle) + cosine * Math.cos(angle);
  const values = [evaluate(start), evaluate(end)];
  const amplitude = Math.hypot(sine, cosine);
  const phase = Math.atan2(sine, cosine);
  const angularGuard = 64 * Number.EPSILON;
  // Extrema are phase+k*pi; include uncertain endpoint coincidences outward.
  for (let k = Math.ceil((start - phase - angularGuard) / Math.PI);
    k <= Math.floor((end - phase + angularGuard) / Math.PI); k++) {
    values.push(k % 2 === 0 ? amplitude : -amplitude);
  }
  return [Math.min(...values), Math.max(...values)];
}

function patchViewInterval(patch, axis, position) {
  const longitude = linearTrigRange(axis.x, axis.z, patch.west, patch.east);
  // cos(latitude)>=0 on [-pi/2,pi/2], so longitude extrema separate exactly.
  const minimum = linearTrigRange(axis.y, longitude[0], patch.south, patch.north)[0];
  const maximum = linearTrigRange(axis.y, longitude[1], patch.south, patch.north)[1];
  const radial = product(patch.radial, [minimum, maximum]);
  const origin = dot(position, axis);
  return [radial[0] - origin, radial[1] - origin];
}

/** Sphere-only Air axes: North +Y, Greenwich +Z, East +X. No absolute solar coordinates. */
export function sphericalReliefBounds(p) {
  key(p?.frameId);
  sourceIdentity(p);
  if (!['radius', 'south', 'north', 'west', 'longitudeSpan', 'heightMin', 'heightMax'].every(k => finite(p[k]))
    || p.radius <= 0 || p.south < -90 || p.north > 90 || p.south > p.north
    || p.longitudeSpan < 0 || p.longitudeSpan > 360 || p.heightMin > p.heightMax
    || p.radius + p.heightMin <= 0 || !finite(p.radius + p.heightMax)) {
    throw RangeError('Invalid spherical relief domain');
  }
  const radians = Math.PI / 180;
  const west = ((p.west % 360) + 360) % 360;
  const latCos = trigRange(p.south * radians, p.north * radians, true);
  const latSin = trigRange(p.south * radians, p.north * radians, false);
  const lonCos = trigRange(west * radians, (west + p.longitudeSpan) * radians, true);
  const lonSin = trigRange(west * radians, (west + p.longitudeSpan) * radians, false);
  const radial = [p.radius + p.heightMin, p.radius + p.heightMax];
  const intervals = [product(radial, product(latCos, lonSin)), product(radial, latSin),
    product(radial, product(latCos, lonCos))];
  // Engineering F64/libm margin, not a formal interval-arithmetic certificate.
  const numericGuardM = 64 * Number.EPSILON * Math.max(1, ...radial.map(Math.abs));
  const min = {}, max = {};
  AXES.forEach((axis, i) => { min[axis] = intervals[i][0] - numericGuardM; max[axis] = intervals[i][1] + numericGuardM; });
  if (!AXES.every(axis => finite(min[axis]) && finite(max[axis]))) throw RangeError('Spherical bound overflow');
  const bounds = Object.freeze({ model: SPHERE_MODEL, frameId: p.frameId, sourceKey: p.sourceKey,
    generation: p.generation, min: Object.freeze(min), max: Object.freeze(max), numericGuardM });
  privatePatches.set(bounds, Object.freeze({ west: west * radians, east: (west + p.longitudeSpan) * radians,
    south: p.south * radians, north: p.north * radians, radial: Object.freeze(radial) }));
  return bounds;
}

/** Offline perspective displacement estimate. Matching IDs are not authenticated asset IO. */
export function projectReliefLodError({ bounds, camera, error, extraErrorM = 0, boundsMethod = 'aabb' }) {
  if (!['aabb', 'spherical-patch'].includes(boundsMethod)) throw RangeError('Unsupported relief bounds method');
  validateBounds(bounds);
  const { basis, normBound } = cameraBasis(camera);
  sourceIdentity(error);
  if (!finite(error.metres) || error.metres < 0
    || !finite(extraErrorM) || extraErrorM < 0) throw RangeError('Invalid LOD projection configuration');
  const viewErrorM = (error.metres + extraErrorM) * normBound;
  const result = { model: PROJECTION_MODEL, boundsMethod, runtimeAdmitted: false, viewErrorM, minDepthM: null };
  const unbounded = reason => Object.freeze({ ...result, kind: 'unbounded', pixelErrorBound: Infinity, reason });
  if (!perspective(camera)) {
    return unbounded('projection-model');
  }
  if (bounds.frameId !== camera.frameId) return unbounded('frame-mismatch');
  if (bounds.sourceKey !== error.sourceKey || bounds.generation !== error.generation) return unbounded('source-mismatch');
  const patch = privatePatches.get(bounds);
  if (boundsMethod === 'spherical-patch' && !patch) return unbounded('patch-unavailable');
  let minDepth = Infinity, maxX = 0, maxY = 0;
  let magnitude = Math.max(1, ...AXES.map(axis => Math.abs(camera.position[axis])));
  if (boundsMethod === 'aabb') for (let i = 0; i < 8; i++) {
    const delta = {};
    AXES.forEach((axis, j) => {
      const point = (i & (1 << j) ? bounds.max : bounds.min)[axis];
      magnitude = Math.max(magnitude, Math.abs(point));
      delta[axis] = point - camera.position[axis];
    });
    minDepth = Math.min(minDepth, dot(delta, camera.forward));
    maxX = Math.max(maxX, Math.abs(dot(delta, camera.right)));
    maxY = Math.max(maxY, Math.abs(dot(delta, camera.up)));
  }
  if (boundsMethod === 'spherical-patch') {
    const ranges = basis.map(axis => patchViewInterval(patch, axis, camera.position));
    minDepth = ranges[2][0];
    maxX = Math.max(...ranges[0].map(Math.abs));
    maxY = Math.max(...ranges[1].map(Math.abs));
    magnitude = Math.max(magnitude, ...patch.radial.map(Math.abs));
  }
  const guard = (boundsMethod === 'spherical-patch' ? 256 : 64) * Number.EPSILON * magnitude * normBound;
  result.minDepthM = minDepth - guard;
  maxX += guard; maxY += guard;
  if (![result.minDepthM, maxX, maxY, viewErrorM].every(finite)) return unbounded('numeric-range');
  if (result.minDepthM <= camera.near + viewErrorM) return unbounded('near-plane');
  const focal = camera.height / (2 * Math.tan(camera.fovYDeg * Math.PI / 360));
  // Divide first: multiplying subnormal metre errors by a small focal scale
  // before dividing by a short depth can erase an otherwise representable bound.
  const ratio = viewErrorM / (result.minDepthM - viewErrorM);
  const scaled = ratio * focal;
  if (viewErrorM > 0 && (!ratio || !scaled)) return unbounded('numeric-range');
  const pixelErrorBound = scaled * Math.hypot(1, maxX / result.minDepthM, maxY / result.minDepthM);
  if (!finite(pixelErrorBound)) return unbounded('numeric-range');
  return Object.freeze({ ...result, kind: 'bounded', pixelErrorBound, reason: 'displacement-bound' });
}

/** Conservative raw-patch frustum test only. Never horizon/occlusion/secondary visibility. */
export function classifyReliefPatch({ bounds, camera, extraErrorM = 0 }) {
  validateBounds(bounds);
  cameraBasis(camera);
  if (!finite(extraErrorM) || extraErrorM < 0) throw RangeError('Invalid frustum error envelope');
  const result = (kind, reason) => Object.freeze({ kind, reason, runtimeAdmitted: false });
  if (!perspective(camera)) return result('unknown', 'projection-model');
  if (bounds.frameId !== camera.frameId) return result('unknown', 'frame-mismatch');
  const patch = privatePatches.get(bounds);
  if (!patch) return result('unknown', 'patch-unavailable');
  const ty = Math.tan(camera.fovYDeg * Math.PI / 360), tx = ty * camera.width / camera.height;
  const combine = (a, scale, b, sign) => Object.fromEntries(AXES.map(k => [k, a[k] * scale + b[k] * sign]));
  const planes = [['near', camera.forward, camera.near],
    ['left', combine(camera.forward, tx, camera.right, 1), 0],
    ['right', combine(camera.forward, tx, camera.right, -1), 0],
    ['bottom', combine(camera.forward, ty, camera.up, 1), 0],
    ['top', combine(camera.forward, ty, camera.up, -1), 0]];
  const magnitude = Math.max(1, ...patch.radial.map(Math.abs), ...AXES.map(k => Math.abs(camera.position[k])));
  for (const [name, normal, constant] of planes) {
    const range = patchViewInterval(patch, normal, camera.position);
    const norm = Math.hypot(normal.x, normal.y, normal.z);
    const guard = 256 * Number.EPSILON * (magnitude * norm + Math.abs(constant)) + extraErrorM * norm;
    const upper = range[1] - constant + guard;
    if (![...range, norm, guard, upper].every(finite)) return result('unknown', 'numeric-range');
    if (upper < 0) return result('outside', name);
  }
  return result('intersecting', 'potentially-visible');
}
