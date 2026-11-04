const UNIT = 2 ** -23;
const MAXIMUM = 2 ** 60, MIN_SPEED = 2 ** -20;
const finite = n => typeof n === 'number' && Number.isFinite(n);

/** Conditional progress only. Callers own interval, same-field slope/speed and segment-domain validity. */
export function reliefLodAdvance(input) {
  const invalid = () => Object.freeze({ kind: 'invalid', reason: 'input-contract', distanceM: 0, runtimeAdmitted: false });
  if (!input || typeof input !== 'object') return invalid();
  const { radialHeightMinM: low, radialHeightMaxM: high, heightEstimateM: height, heightErrorM: error,
    fieldLipschitzUpperBound: lipschitz, raySpeedUpperBound: speed,
    maxDistanceM: maximum, domainDistanceM: domain } = input;
  if (![low, high, height, error, lipschitz, speed, maximum, domain].every(finite)
    || [low, high, height].some(n => Math.abs(n) > MAXIMUM) || low > high
    || [error, maximum, domain].some(n => n < 0 || n > MAXIMUM)
    || lipschitz < 1 || lipschitz > 1e6 || speed < MIN_SPEED || speed > 1e6) return invalid();
  const guard = 32 * UNIT * (Math.abs(low) + Math.abs(high) + Math.abs(height) + error + 1);
  const fieldLowerM = low - height - error - guard, fieldUpperM = high - height + error + guard;
  const result = { fieldLowerM, fieldUpperM, runtimeAdmitted: false };
  if (!(fieldLowerM > 0)) return Object.freeze({ ...result, kind: 'uncertain', reason: 'not-proven-outside', distanceM: 0 });
  const distanceM = Math.min(fieldLowerM / (lipschitz * speed) * (1 - 64 * UNIT), maximum, domain);
  return distanceM >= 2 ** -126 && finite(distanceM)
    ? Object.freeze({ ...result, kind: 'advance', reason: 'positive-lower-field', distanceM })
    : Object.freeze({ ...result, kind: 'uncertain', reason: 'no-positive-progress', distanceM: 0 });
}
