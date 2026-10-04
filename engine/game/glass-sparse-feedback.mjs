import { decodePublishedGlassPose } from './glass-gpu-feedback.mjs';

export const SPARSE_GLASS_FEEDBACK_BYTES = 132;
export const SPARSE_GLASS_FEEDBACK_OFFSETS = Object.freeze({ header: 0, pose: 64, root: 112, surface: 116 });

const MIN_NORMAL = 2 ** -126;
const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const powerOfTwo = value => integerIn(value, 1, 32768) && (value & (value - 1)) === 0;

/** Compact feedback trusts authoritative upstream publisher status only.
 * It cannot certify directory ordering, node contents/shared faces, or zero tails;
 * those require the full publication and its upstream GPU validation.
 */
export function decodeSparseGlassGpuFeedback(data, options = {}) {
  const { tileCapacity, nodeCapacity, referenceCapacity, pitch, tileCells, geometry,
    maxParticles = 8192 } = options;
  const support = Math.fround(geometry?.influenceM), radius = Math.fround(geometry?.radiusM);
  const expectedPitch = Math.fround(pitch);
  if (!integerIn(tileCapacity, 1, 2048) || !integerIn(nodeCapacity, 1, 1048576)
    || !powerOfTwo(referenceCapacity) || !integerIn(tileCells, 2, 16)
    || !integerIn(maxParticles, 0, 8192)
    || !Number.isFinite(pitch) || !Number.isFinite(geometry?.influenceM) || !Number.isFinite(geometry?.radiusM)
    || geometry.influenceM !== support || geometry.radiusM !== radius
    || !Number.isFinite(expectedPitch) || expectedPitch < MIN_NORMAL
    || !Number.isFinite(support) || support < MIN_NORMAL || support > 1
    || !Number.isFinite(radius) || radius < MIN_NORMAL || radius >= support) {
    throw new RangeError('Invalid sparse feedback producer configuration');
  }
  if (!(data instanceof ArrayBuffer) || data.byteLength !== SPARSE_GLASS_FEEDBACK_BYTES) {
    throw new RangeError('Invalid sparse glass feedback buffer');
  }
  const words = new Uint32Array(data), floats = new Float32Array(data);
  if (words[28] || words[29]) {
    throw new Error(`GPU liquid update rejected (root=${words[28]}, surface=${words[29]}); coherent view retained`);
  }
  const tileCount = words[1], nodeCount = words[2], particleCount = words[3];
  if (words[0] !== 3 || tileCount > tileCapacity || nodeCount > nodeCapacity
    || particleCount > maxParticles || floats[4] !== expectedPitch || floats[5] !== support
    || words[6] !== tileCells || words[7] !== nodeCapacity || floats[8] !== radius
    || words[9] !== 0 || words[10] !== tileCapacity || words[11] !== referenceCapacity
    || words[12] > 1000000000 || words[13] || words[14] || words[15]
    || words[26] || words[27]) {
    throw new RangeError('Invalid sparse glass published header');
  }
  const nodesPerTile = (tileCells + 1) ** 3;
  const references = words[12] / nodesPerTile;
  if (nodeCount !== tileCount * nodesPerTile || !Number.isInteger(references)
    || references > referenceCapacity || references < tileCount
    || (tileCount === 0 && (words[12] !== 0 || particleCount !== 0))
    || (tileCount > 0 && particleCount === 0)) {
    throw new RangeError('Invalid sparse glass visit counters');
  }
  if (words[30] !== nodeCount || words[31] !== tileCount || words[32] !== words[12]) {
    throw new Error('GPU sparse liquid field reconstruction is incomplete');
  }
  return { ...decodePublishedGlassPose(floats.subarray(16, 28), { geometric: true }), nodeCount, tileCount };
}
