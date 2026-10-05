import { decodePublishedGlassPose } from '../game/glass-gpu-feedback.mjs';

const f32 = Math.fround;
const MIN_NORMAL = 2 ** -126;
export const FilmRoutingAbi = Object.freeze({ maxParticles: 8192, uniformBytes: 48, version: 1 });

export function createGlassFilmRoutingSpec(scene, { maxVerticalSpeedMps = .04 } = {}) {
  const vessel = scene?.vessel;
  if (!vessel || ![vessel.outerRadius, vessel.height].every(value => Number.isFinite(value) && value > 0))
    throw RangeError('film routing scene vessel');
  if (![scene.density?.mass, scene.density?.restDensity].every(value => Number.isFinite(value) && value > 0)
    || f32(scene.surface?.particleVolume) !== f32(scene.density.mass / scene.density.restDensity))
    throw RangeError('film routing scene volume/mass mismatch');
  // The pose origin is the bottom center. Pad rounding outwards, not inwards.
  const bound = Math.hypot(vessel.outerRadius, vessel.height) * (1 + 1e-4 + 32 * 2 ** -23);
  return createFilmRoutingSpec({ floorY: scene.floorY, radiusM: scene.radius,
    contactToleranceM: scene.tolerance * 8, footprintM: scene.surface.support,
    vesselRadiusM: bound, maxVerticalSpeedMps, volumeM3: scene.surface.particleVolume });
}

/** Conservative render ownership, not phase transfer in the physical solver. */
export function createFilmRoutingSpec({ floorY, radiusM, contactToleranceM, footprintM,
  vesselRadiusM, maxVerticalSpeedMps, volumeM3 } = {}) {
  const values = { floorY, radiusM, contactToleranceM, footprintM, vesselRadiusM,
    maxVerticalSpeedMps, volumeM3 };
  for (const [key, value] of Object.entries(values)) {
    const rounded = f32(value);
    if (!Number.isFinite(value) || !Number.isFinite(rounded)
      || (key === 'floorY' ? Math.abs(rounded) > 4096 : rounded < MIN_NORMAL))
      throw RangeError(`film routing ${key}`);
    values[key] = rounded;
  }
  if (values.radiusM > 1 || values.footprintM < values.radiusM || values.footprintM > 1
    || values.vesselRadiusM > 10 || values.contactToleranceM >= values.radiusM
    || values.maxVerticalSpeedMps > 10 || values.volumeM3 > .001
    || f32(values.floorY + values.radiusM) <= values.floorY
    || values.contactToleranceM < 32 * 2 ** -23 * Math.abs(values.floorY + values.radiusM))
    throw RangeError('film routing metrics/precision');
  return Object.freeze(values);
}

/** Exactly representable particle indices; active prefix and zero tails. */
export function filmRoutingLayout(capacity) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > FilmRoutingAbi.maxParticles)
    throw RangeError('film routing capacity');
  return Object.freeze({ capacity, header: 0, bulkIds: 4, filmIds: 4 + capacity,
    bulkPositions: 4 + 2 * capacity, filmDeposits: 4 + 6 * capacity,
    words: 4 + 10 * capacity, bytes: (4 + 10 * capacity) * 4 });
}

export function packFilmRoutingParameters(count, capacity, spec) {
  const layout = filmRoutingLayout(capacity);
  if (!Number.isInteger(count) || count < 0 || count > capacity) throw RangeError('film routing count');
  const canonical = createFilmRoutingSpec(spec);
  for (const key of Object.keys(canonical)) if (canonical[key] !== spec[key])
    throw RangeError('film routing canonical metrics');
  const words = new Uint32Array(12), floats = new Float32Array(words.buffer);
  words.set([count, capacity, layout.words, 0]);
  floats.set([spec.floorY, spec.radiusM, spec.contactToleranceM, spec.footprintM], 4);
  floats.set([spec.vesselRadiusM, spec.maxVerticalSpeedMps, spec.volumeM3, 0], 8);
  return words;
}

/** f64 oracle; uncertainty near a boundary remains bulk. Grounding is a render rule. */
export function routeLiquidFilmReference(positions, velocities, pose, spec, capacity = positions.length / 4) {
  if (!(positions instanceof Float32Array) || positions.length % 4
    || !(velocities instanceof Float32Array) || velocities.length !== positions.length)
    throw TypeError('film routing packed particle records');
  const count = positions.length / 4, layout = filmRoutingLayout(capacity);
  packFilmRoutingParameters(count, capacity, spec);
  const vessel = decodePublishedGlassPose(pose);
  const words = new Uint32Array(layout.words), floats = new Float32Array(words.buffer);
  let bulkCount = 0, filmCount = 0;
  const center = f32(spec.floorY + spec.radiusM);
  const localGuard = x => 32 * 2 ** -23 * Math.abs(x);
  for (let i = 0; i < count; i++) {
    const p = positions.subarray(4 * i, 4 * i + 4), v = velocities.subarray(4 * i, 4 * i + 4);
    if (!p.every(Number.isFinite) || !v.every(Number.isFinite) || p[3] !== 1 || v[3] !== 0
      || p.slice(0, 3).some(value => Math.abs(value) > 4096)) throw RangeError('film routing active records');
    const guardY = localGuard(p[1]) + localGuard(center);
    const guardXZ = Math.max(localGuard(p[0]), localGuard(p[2]))
      + Math.max(localGuard(vessel.position.x), localGuard(vessel.position.z));
    const nearGround = Math.abs(p[1] - center) + guardY < spec.contactToleranceM;
    const slow = Math.abs(v[1]) + localGuard(v[1]) < spec.maxVerticalSpeedMps;
    // A vertical cylinder enclosing the complete vessel sphere keeps this
    // footprint clear at any film height and any frozen vessel orientation.
    const distance = Math.hypot(p[0] - vessel.position.x, p[2] - vessel.position.z);
    const outside = distance > spec.vesselRadiusM + spec.footprintM + guardXZ;
    const filmPrecision = spec.footprintM >= Math.max(localGuard(p[0]), localGuard(p[2]));
    if (nearGround && slow && outside && filmPrecision) {
      words[layout.filmIds + filmCount] = i;
      floats.set([p[0], p[2], spec.volumeM3, 0], layout.filmDeposits + 4 * filmCount++);
    } else {
      words[layout.bulkIds + bulkCount] = i;
      floats.set(p, layout.bulkPositions + 4 * bulkCount++);
    }
  }
  words.set([1, count, bulkCount, filmCount]);
  return Object.freeze({ words, layout, bulkCount, filmCount,
    volumeM3: count * spec.volumeM3, filmVolumeM3: filmCount * spec.volumeM3,
    scope: 'render partition only; no wetting, clipped film or solver transfer' });
}
