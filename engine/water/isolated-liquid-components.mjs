import { createLiquidGeometricSpec } from './geometric-field.mjs';

const f32 = Math.fround;
const MIN_NORMAL = 2 ** -126;
const MAX_PARTICLES = 8192;
const MAX_LOCAL_M = 4096;
const DEFAULT_MAX_PAIRS = 16777216;

function isolationDistanceM(spec) {
  // Separate complete kernel supports as well as the contact-adjusted mass ball:
  // overlap outside that ball can create a positive weighted-center bridge.
  return Math.max(2 * spec.influenceM, spec.influenceM + 2 * spec.radiusM);
}

function validateSpec(spec) {
  if (!spec || !Number.isFinite(spec.influenceM) || !Number.isFinite(spec.radiusM)
    || f32(spec.influenceM) !== spec.influenceM || f32(spec.radiusM) !== spec.radiusM
    || !(spec.influenceM >= MIN_NORMAL && spec.influenceM <= 1)
    || !(spec.radiusM >= MIN_NORMAL && spec.radiusM < spec.influenceM)
    || !Number.isInteger(spec.maxVisits) || spec.maxVisits < 1 || spec.maxVisits > 8192) {
    throw new RangeError('invalid geometric liquid specification');
  }
  const canonical=createLiquidGeometricSpec({influenceM:spec.influenceM,
    particleVolumeM3:spec.particleVolumeM3,maxVisits:spec.maxVisits});
  if(canonical.radiusM!==spec.radiusM)throw new RangeError('geometric mass/radius mismatch');
  const isolationM = isolationDistanceM(spec);
  const isolation2 = isolationM * isolationM;
  if (!(isolationM > 0) || !(isolation2 > 0) || !Number.isFinite(isolation2)) {
    throw new RangeError('invalid geometric liquid specification');
  }
  return isolation2 * (1 + 16 * Number.EPSILON);
}

function validatePositions(positions) {
  if (!(positions instanceof Float32Array) || positions.length % 4
    || positions.length > MAX_PARTICLES * 4) {
    throw new TypeError('isolated liquid components require finite canonical vec4 positions');
  }
  for (let i = 0; i < positions.length; i += 4) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2], w = positions[i + 3];
    if (![x, y, z, w].every(Number.isFinite)) {
      throw new TypeError('isolated liquid components require finite canonical vec4 positions');
    }
    if (w !== 1) throw new RangeError('isolated liquid components require canonical vec4 w');
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > MAX_LOCAL_M) {
      throw new RangeError('geometric liquid requires rebased local coordinates');
    }
  }
}

/**
 * Bounded CPU reference: complete kernel support and exact mass ball are isolated.
 * Isolation uses spec.influenceM, never solver h.
 * Conservative contact-adjusted radius is 2*radiusM. Pair budget is checked
 * before any classification; exhaustion rejects the whole request.
 */
export function classifyIsolatedLiquidComponents(positions, spec, {
  maxPairs = DEFAULT_MAX_PAIRS,
} = {}) {
  validatePositions(positions);
  const isolation2 = validateSpec(spec);
  if (!Number.isInteger(maxPairs) || maxPairs < 0 || maxPairs > DEFAULT_MAX_PAIRS) {
    throw new RangeError('isolated liquid pair budget exceeded');
  }
  const count = positions.length / 4;
  const pairCount = count < 2 ? 0 : count * (count - 1) / 2;
  if (pairCount > maxPairs) throw new RangeError('isolated liquid pair budget exceeded');
  const eligible = new Uint8Array(count);
  eligible.fill(1);
  for (let i = 0; i < count; i++) {
    const ia = i * 4;
    for (let j = i + 1; j < count; j++) {
      const ja = j * 4;
      const dx = positions[ia] - positions[ja];
      const dy = positions[ia + 1] - positions[ja + 1];
      const dz = positions[ia + 2] - positions[ja + 2];
      if (dx * dx + dy * dy + dz * dz <= isolation2) {
        eligible[i] = 0;
        eligible[j] = 0;
      }
    }
  }
  const indices = [];
  for (let i = 0; i < count; i++) if (eligible[i]) indices.push(i);
  return Object.freeze(indices);
}
