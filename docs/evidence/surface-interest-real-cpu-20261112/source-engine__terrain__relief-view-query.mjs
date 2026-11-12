const RAD = Math.PI / 180;
const validVector = v => v && [v.x, v.y, v.z].every(Number.isFinite);

/** Bounded f64 IO hints from the published radial field, not a collision solver. */
export function createReliefViewRayQuery({ radius, relief, packet, maxSteps = 256,
  maxDistance = 30000 } = {}) {
  if (!Number.isFinite(radius) || radius < 100000 || typeof relief?.sampleHeight !== 'function'
    || relief.verticalCrs !== 3855 || !(packet instanceof Float32Array)
    || packet.length < 16 || ![1, 2, 3, 4].includes(packet[0]) || packet[1] !== 1
    || ![packet[4], packet[5], packet[6]].every(Number.isFinite)
    || packet[4] < -12000 || packet[5] > 10000 || packet[4] > packet[5]
    || packet[6] < 1 || packet[6] > 10000) throw TypeError('Published relief view field');
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 256
    || !Number.isFinite(maxDistance) || maxDistance < 1 || maxDistance > 50000) {
    throw RangeError('Relief view query budget');
  }
  const memo = [];
  const localPackets = new WeakMap();
  let calls = 0, samples = 0, memoHits = 0, unresolved = 0;

  function trace(ro, rd) {
    const r = Math.hypot(ro.x, ro.y, ro.z);
    // Distant views keep the existing reference-body addressing, not a 30km clip.
    if (r - radius > maxDistance) return undefined;
    const field = relief.traceFieldForBall?.(ro, maxDistance) ?? relief;
    let bounds = packet;
    if (field !== relief) {
      bounds = localPackets.get(field);
      if (!bounds) {
        if (typeof field?.sampleHeight !== 'function' || typeof field?.gpuPacket !== 'function') {
          throw TypeError('Local relief trace field');
        }
        bounds = field.gpuPacket(radius);
        if (!(bounds instanceof Float32Array) || bounds.length < 16
          || ![bounds[4], bounds[5], bounds[6]].every(Number.isFinite)
          || bounds[4] < packet[4] || bounds[5] > packet[5] || bounds[4] > bounds[5]
          || bounds[6] < 1 || bounds[6] > 10000) throw RangeError('Local relief trace bounds');
        localPackets.set(field, bounds);
      }
    }
    const minimum = bounds[4], maximum = bounds[5];
    const outer = radius + maximum + .1, inner = radius + minimum - .1;
    const bound = bounds[6], slope = Math.sqrt(Math.max(0, bound * bound - 1));
    if (r < inner) return null;
    const along = ro.x * rd.x + ro.y * rd.y + ro.z * rd.z;
    // Perpendicular distance avoids subtracting two ~R^2 values near the limb.
    const cx = ro.y * rd.z - ro.z * rd.y;
    const cy = ro.z * rd.x - ro.x * rd.z;
    const cz = ro.x * rd.y - ro.y * rd.x;
    const impact = Math.hypot(cx, cy, cz);
    const discriminant = (outer - impact) * (outer + impact);
    if (discriminant < 0) return null;
    const root = Math.sqrt(discriminant);
    let t = Math.max(0, -along - root);
    const end = Math.min(maxDistance, -along + root);
    if (t > end) return null;
    // Before the first root, r >= inner. Angular momentum bounds tangential
    // speed, so a steep distant ridge does not slow a purely radial query.
    const angularRate = slope * Math.min(1, impact / inner);
    for (let i = 0; i < maxSteps; i++) {
      const x = ro.x + rd.x * t, y = ro.y + rd.y * t, z = ro.z + rd.z * t;
      const distance = Math.hypot(x, y, z);
      const lat = Math.asin(Math.max(-1, Math.min(1, y / distance))) / RAD;
      const lon = Math.atan2(x, z) / RAD;
      const height = field.sampleHeight(lat, lon); samples++;
      if (!Number.isFinite(height) || height < minimum - .01 || height > maximum + .01) {
        throw RangeError('Relief view sample outside published bounds');
      }
      const residual = distance - radius - height;
      if (Math.abs(residual) <= .05) return t;
      // Never select a far-side exit when the camera is below the active field.
      if (residual < 0) return null;
      if (t >= end) return null;
      // Radial descent decreases monotonically along a straight ray. Its current
      // value bounds every future descent, unlike the old all-angle value of1.
      let stepBound = bound, stepAngular = angularRate, limit = Infinity;
      const local = field.traceStepBound?.(lat, lon, distance);
      if (local) {
        if (!Number.isFinite(local.bound) || local.bound < 1 || local.bound > bound
          || !Number.isFinite(local.maxStep) || local.maxStep <= 0) throw RangeError('Local relief step bounds');
        // Near the edge use the full bound, avoiding asymptotic boundary steps.
        if (local.maxStep >= 1) {
          stepBound = local.bound;
          stepAngular = Math.sqrt(Math.max(0, stepBound * stepBound - 1)) * Math.min(1, impact / inner);
          limit = Math.min(limit, local.maxStep);
        }
      }
      const rate = Math.min(stepBound, Math.max(0, -(along + t) / distance) + stepAngular);
      if (!(rate > 0)) return null;
      const next = Math.min(end, t + Math.min(limit, residual / rate) * .9999);
      if (!(next > t)) break;
      t = next;
    }
    unresolved++;
    return null;
  }

  function query(origin, direction) {
    calls++;
    if (!validVector(origin) || !validVector(direction)) throw TypeError('Relief view ray');
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (Math.abs(length - 1) > 1e-10) throw RangeError('Normalized relief view direction required');
    const key = [origin.x, origin.y, origin.z, direction.x, direction.y, direction.z];
    const cached = memo.find(item => item.key.every((value, i) => value === key[i]));
    if (cached) { memoHits++; return cached.value; }
    const value = trace(origin, direction);
    memo.push({ key, value }); if (memo.length > 16) memo.shift();
    return value;
  }
  query.stats = () => ({ calls, samples, memoHits, unresolved, resident: memo.length });
  return Object.freeze(query);
}
