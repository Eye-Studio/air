/** Optional trailer after the v1 fine height array; never replaces height words. */
export const FINE_PARENT_TRACE_TAG = 8388607;
export const FINE_PARENT_TRACE_VERSION = 1;
export const FINE_PARENT_TRACE_WORDS = 12;
export const FINE_PARENT_TRACE_DISTANCE_GUARD = 1 / 32768;
export const FINE_PARENT_TRACE_SLOTS = Object.freeze({
  tag: 0, version: 1, parentBound: 2, supportRadius: 3,
  centerX: 4, centerY: 5, centerZ: 6, minimumRadius: 7,
});
