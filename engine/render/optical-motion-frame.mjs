export const OPTICAL_MOTION_FLAGS = Object.freeze({ ENABLED: 1, STATIC_WORLD: 2, SPHERES: 4 });

/** Render generations refer to consecutive presented frames, not simulation ticks.
 * Caller retains queued snapshots and previous geometry in the CURRENT origin. */
export function packOpticalMotionFrame({ currentGeneration, previousGeneration, topologyId,
  enabled = false, staticWorld = false, spheres = false } = {}) {
  for (const value of [currentGeneration, previousGeneration])
    if (!Number.isInteger(value) || value < 0 || value > 0xfffffffe) throw RangeError('Invalid optical motion generation/topology');
  if (!Number.isInteger(topologyId) || topologyId < 0 || topologyId > 0xffffffff) throw RangeError('Invalid optical motion topology');
  for (const value of [enabled, staticWorld, spheres]) if (typeof value !== 'boolean') throw TypeError('Optical motion policy must be boolean');
  if (enabled && (currentGeneration === 0 || previousGeneration + 1 !== currentGeneration)) throw RangeError('Consecutive presented generations required');
  const flags = (enabled ? 1 : 0) | (staticWorld ? 2 : 0) | (spheres ? 4 : 0);
  return new Uint32Array([currentGeneration, previousGeneration, topologyId, flags]);
}
