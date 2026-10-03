/** Optional static horizontal world floor in the existing 128-byte motion ABI.
 * Solver-local meters: height at float11, matching exact flags at float15/23.
 */
export function validateLiquidFloorPacket(parameters) {
  const height = parameters[11], enabled = parameters[15];
  if (!Number.isFinite(height) || ![0, 1].includes(enabled) || parameters[23] !== enabled) {
    throw new RangeError('invalid liquid floor metadata');
  }
  if (enabled === 0) {
    if (height !== 0) throw new RangeError('disabled liquid floor must have zero height');
    return;
  }
  if (Math.abs(height) > 4096 || !(Math.fround(height + parameters[8]) > height)) {
    throw new RangeError('liquid floor must resolve particle radius in solver-local meters');
  }
}
