import { validateLiquidFloorPacket } from '../../engine/water/floor-packet.mjs';

/** Independent half-space/normal-velocity invariants on actual GPU snapshots. */
export function validateGlassFloorContacts(parameters, actual, count, name = 'glass frame') {
  validateLiquidFloorPacket(parameters);
  if (parameters[15] === 0) return null;
  if (!Number.isInteger(count) || count < 0 || actual.length !== count * 8) {
    throw new Error(`${name}: invalid floor population`);
  }
  let minClearance = Infinity, activeContacts = 0;
  for (let p = 0; p < count; p++) {
    const clearance = actual[p * 4 + 1] - parameters[11] - parameters[8];
    if (!Number.isFinite(clearance) || clearance < -2e-6) {
      throw new Error(`${name} particle${p}: penetrates world floor ${clearance}m`);
    }
    minClearance = Math.min(minClearance, clearance);
    const vy = actual[count * 4 + p * 4 + 1];
    if (!Number.isFinite(vy)) throw new Error(`${name}: nonfinite floor velocity`);
    if (clearance <= parameters[9] * 8) {
      activeContacts++;
      if (vy < -1e-5) throw new Error(`${name} particle${p}: inward world-floor velocity ${vy}m/s`);
    }
  }
  return { minClearance: Number.isFinite(minClearance) ? minClearance : null, activeContacts };
}
