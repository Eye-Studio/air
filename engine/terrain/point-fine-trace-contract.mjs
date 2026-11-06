export const POINT_FINE_TRACE_TAG = 8388606;
export const POINT_FINE_TRACE_VERSION = 1;
export const POINT_FINE_TRACE_WORDS = 16;
export const POINT_FINE_TRACE_DISTANCE_GUARD = 1 / 32768;
export const POINT_FINE_TRACE_MAX_RADIUS = 2 ** 40;
export const POINT_FINE_TRACE_DOMAIN_CONTRACT = Object.freeze({
  tag: POINT_FINE_TRACE_TAG, version: POINT_FINE_TRACE_VERSION,
  words: POINT_FINE_TRACE_WORDS, distanceGuard: POINT_FINE_TRACE_DISTANCE_GUARD,
  maxRadius: POINT_FINE_TRACE_MAX_RADIUS,
  slots: Object.freeze({
    tag: 0, version: 1, parentBound: 2, supportRadius: 3,
    centerX: 4, centerY: 5, centerZ: 6, minimumRadius: 7,
    westPlaneX: 8, westPlaneZ: 9, eastPlaneX: 10, eastPlaneZ: 11,
    southSine: 12, northSine: 13,
  }),
});
