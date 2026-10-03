/** Portable 48-byte vessel/time state, local to the particle solver origin. */
export function packLiquidVesselState(parameters, seconds = 0) {
  if (!(parameters instanceof Float32Array) || parameters.length !== 28
    || !parameters.every(Number.isFinite)) throw new TypeError('packed motion parameters required');
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('simulation time must be finite and nonnegative');
  const high = Math.fround(seconds), low = Math.fround(seconds - high);
  if (!Number.isFinite(high) || !Number.isFinite(low)) throw new RangeError('simulation time exceeds GPU range');
  if (seconds > 0 && high === 0 && low === 0) throw new RangeError('simulation time underflows GPU range');
  const state = new Float32Array([...parameters.slice(12, 20), high, low, 0, 0]);
  // Motion position.w is collider metadata, not the vessel state's opaque word.
  state[3] = 0;
  if (state.slice(0, 3).some(v => Math.abs(v) > 4096)) throw new RangeError('vessel state must use local meters');
  if (Math.abs(Math.hypot(...state.slice(4, 8)) - 1) > 1e-5) throw new RangeError('vessel state quaternion must be normalized');
  return state;
}
