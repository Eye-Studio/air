// Pure optional sampling policy, not a GPU/pass owner. Keep pathCosineSample's
// four equal-area radial disk bands and its within-band jitter unchanged.
const i32 = value => Number.isInteger(value) && value >= -0x80000000 && value <= 0x7fffffff;
const u32 = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

function validateCount(count) {
  if (!Number.isInteger(count) || ![1, 2, 4].includes(count)) {
    throw RangeError('count must be the integer 1, 2 or 4');
  }
  return count;
}

export function budgetSampleCount(count = 4) {
  return validateCount(count);
}

// Murmur3 finalizer, deliberately distinct from pathMixBits. All operations
// wrap at 32 bits, matching WGSL u32, including signed pixel bitcasts.
function budgetMix(value) {
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b) >>> 0;
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}

function rotation(pixel, tick) {
  return budgetMix(budgetMix((pixel[0] ^ 0xa511e9b3) >>> 0)
    ^ budgetMix((pixel[1] ^ 0x63d83595) >>> 0)
    ^ budgetMix((tick ^ 0xb5297a4d) >>> 0)) & 3;
}

/** lane is in [0,count); pixel is a dense signed-i32 pair; tick is u32. */
export function budgetStratum(pixel, tick, lane, count = 4) {
  validateCount(count);
  if (!Array.isArray(pixel) || pixel.length !== 2 ||
      ![0, 1].every(i => Object.hasOwn(pixel, i) && i32(pixel[i]))) {
    throw RangeError('pixel must be a dense signed i32 pair');
  }
  if (!u32(tick)) throw RangeError('tick must be a u32 integer');
  if (!Number.isInteger(lane) || lane < 0 || lane >= count) {
    throw RangeError('lane must be an integer in [0,count)');
  }
  if (count === 4) return lane;
  return (rotation(pixel, tick) + lane * (4 / count)) & 3;
}

export function selectIndirectStrata(pixel, tick, count = 4) {
  validateCount(count);
  return Array.from({ length: count }, (_, lane) => budgetStratum(pixel, tick, lane, count));
}

/** Average all sampled radiances, including blocked/zero samples, not survivors. */
export function indirectSampleWeight(count = 4) {
  return 1 / validateCount(count);
}

/**
 * No bindings, frame ABI, unit or format changes. The integrator must use
 * BUDGET_SAMPLE_COUNT for its loop and BUDGET_SAMPLE_WEIGHT for its estimator.
 * WGSL callers must supply lane < BUDGET_SAMPLE_COUNT (CPU rejects otherwise).
 * Deterministic hashing is not a proof of stochastic independence or temporal
 * convergence; fewer rays increase variance, especially at narrow apertures.
 */
export function createIndirectSampleBudgetWGSL(count = 4) {
  validateCount(count);
  const header = `const BUDGET_SAMPLE_COUNT: u32 = ${count}u;
const BUDGET_SAMPLE_WEIGHT: f32 = ${indirectSampleWeight(count).toFixed(2)};
`;
  if (count === 4) return header + `
fn budgetStratum(pixel: vec2i, tick: u32, lane: u32) -> u32 {
  return lane;
}
`;
  return header + `
fn budgetMix(value: u32) -> u32 {
  var x = value;
  x = (x ^ (x >> 16u)) * 0x85ebca6bu;
  x = (x ^ (x >> 13u)) * 0xc2b2ae35u;
  return x ^ (x >> 16u);
}

fn budgetStratum(pixel: vec2i, tick: u32, lane: u32) -> u32 {
  let rotation = budgetMix(budgetMix(bitcast<u32>(pixel.x) ^ 0xa511e9b3u)
    ^ budgetMix(bitcast<u32>(pixel.y) ^ 0x63d83595u)
    ^ budgetMix(tick ^ 0xb5297a4du)) & 3u;
  return (rotation + lane * ${4 / count}u) & 3u;
}
`;
}
