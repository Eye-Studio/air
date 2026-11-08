const fields = ['generation', 'viewId', 'sceneEpoch', 'opticsEpoch', 'transportEpoch', 'originEpoch'];
const epochs = ['sceneEpoch', 'opticsEpoch', 'transportEpoch', 'originEpoch'];
const uintEpoch = value => Number.isInteger(value) && value >= 0 && value <= 0xfffffffe;

/** Presented-frame continuity only, not GPU submission or resource attestation.
 * Camera movement uses motion correspondence and must not become an epoch cut. */
export function snapshotOpticalTemporalFrame(frame) {
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)
      || Reflect.ownKeys(frame).length !== fields.length
      || !fields.every(key => Object.hasOwn(frame, key)))
    throw TypeError('Optical temporal frame requires exactly six own fields');
  // Read each value once and retain no reference to caller-owned state.
  const copy = Object.fromEntries(fields.map(key => [key, frame[key]]));
  if (!uintEpoch(copy.generation) || !epochs.every(key => uintEpoch(copy[key])))
    throw RangeError('Optical temporal generations/epochs must be uint32 through 0xfffffffe');
  if (typeof copy.viewId !== 'string' || copy.viewId.length === 0 || copy.viewId.length > 128)
    throw TypeError('Optical temporal viewId must be a nonempty string of at most 128 code units');
  return Object.freeze(copy);
}

export function opticalTemporalFramesCompatible(previous, current) {
  const next = snapshotOpticalTemporalFrame(current);
  if (previous === null) return false;
  const before = snapshotOpticalTemporalFrame(previous);
  return next.generation === before.generation + 1 && next.viewId === before.viewId
    && epochs.every(key => next[key] === before[key]);
}
