/** Optional trailer after v1 fine heights; header15 points at this current payload. */
export const FINE_PARENT_TRACE_TAG = 8388607;
export const FINE_PARENT_TRACE_VERSION = 3;
export const FINE_PARENT_TRACE_WORDS = 16;
export const FINE_PARENT_TRACE_DISTANCE_GUARD = 1 / 32768;
export const FINE_PARENT_TRACE_SLOTS = Object.freeze({
  tag: 0, version: 1, parentBound: 2, supportRadius: 3,
  centerX: 4, centerY: 5, centerZ: 6, minimumRadius: 7,
  westPlaneX: 8, westPlaneZ: 9, eastPlaneX: 10, eastPlaneZ: 11,
  southSine: 12, northSine: 13,
});
