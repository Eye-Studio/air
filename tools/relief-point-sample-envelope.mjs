// QA-only rounded pointHeightSample bounds. No world/field clearance implied.
import { f32Input, f32Sub, f32Mul } from './relief-f32-ops.mjs';
import { f32Mix, f32Smoothstep } from './relief-f32-blend.mjs';

const check = (ok, message) => { if (!ok) throw Error(`Point sample envelope: ${message}`); };
const pair = a => Array.isArray(a) && a.length === 2 && a.every(v => Number.isFinite(v) && Math.fround(v) === v) && a[0] <= a[1];
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const includeZero = a => [Math.min(0, a[0]), Math.max(0, a[1])];
function fraction(range) {
  if (Math.floor(range[0]) !== Math.floor(range[1])) return [0, 1];
  const base = Math.floor(range[0]);
  // For admitted nonnegative F32 coordinates <=1024, subtraction of floor is
  // exact (or subtracts zero); possible subnormal flush is included explicitly.
  const lo = f32Input(range[0] - base), hi = f32Input(range[1] - base);
  return [lo[0], hi[1]];
}

export function boundReliefPointSampleF32(source, coordinate, { maxWork = 8192 } = {}) {
  check(source && Number.isInteger(source.width) && source.width >= 3 && source.width <= 1025
    && Number.isInteger(source.height) && source.height >= 3 && source.height <= 1025
    && source.hierarchy?.stats?.width === source.width && source.hierarchy.stats.height === source.height
    && source.hierarchy.stats.periodicX === false && typeof source.hierarchy.range === 'function'
    && typeof source.hierarchy.sample === 'function'
    && (source.frame instanceof Float32Array || Array.isArray(source.frame) && Object.isFrozen(source.frame))
    && !(source.frame.buffer instanceof SharedArrayBuffer)
    && source.frame.length === 32 && Array.from(source.frame).every(v => Number.isFinite(v) && Math.fround(v) === v)
    && source.frame[7] === source.width && source.frame[11] === source.height && source.frame[15] > 0,
  'complete nonperiodic point source/frame required');
  check(coordinate && pair(coordinate.x) && pair(coordinate.y), 'ordered F32 coordinate intervals required');
  check(Number.isInteger(maxWork) && maxWork >= 1 && maxWork <= 1_000_000, 'bounded source work required');
  const x = [...coordinate.x], y = [...coordinate.y];
  const last = [source.width - 1, source.height - 1];
  const result = (values, reason = null) => freeze({ ...values, reason,
    operationTreeSupported: reason === null, arbitraryReassociationSupported: false,
    mappingCertificate: false, portableWgslCertificate: false, fieldCertificate: false,
    canRejectRay: false, performanceAccepted: false });
  // Comparison and floor may independently flush a negative subnormal input.
  // Do not infer an outside-only branch or a nonnegative floor from one choice.
  if ([x, y].some(a => a[0] < 0 && a[1] > -(2 ** -126))) {
    return result({ height: null, weight: null, outsidePossible: true, outsideOnly: false,
      rectangle: null, sourceRange: null, fraction: null }, 'Negative subnormal coordinate branch/floor domain unresolved');
  }
  if (x[1] < 0 || x[0] > last[0] || y[1] < 0 || y[0] > last[1]) {
    return result({ height: [0, 0], weight: [0, 0], outsidePossible: true, outsideOnly: true,
      rectangle: null, sourceRange: null, fraction: null });
  }
  const outsidePossible = x[0] < 0 || x[1] > last[0] || y[0] < 0 || y[1] > last[1];
  const inside = [x, y].map((a, i) => [Math.max(0, a[0]), Math.min(last[i], a[1])]);
  const rectangle = { x0: inside[0][0], x1: inside[0][1], y0: inside[1][0], y1: inside[1][1] };
  const sourceRange = source.hierarchy.range({ ...rectangle, maxWork });
  check(sourceRange && pair([sourceRange.minimum, sourceRange.maximum]), 'finite raw source extrema required');
  try {
    const samples = [sourceRange.minimum, sourceRange.maximum], fx = fraction(inside[0]), fy = fraction(inside[1]);
    const oneCell = inside.every(a => Math.floor(a[0]) === Math.floor(a[1]));
    let height;
    if (oneCell) {
      const ax = Math.floor(inside[0][0]), ay = Math.floor(inside[1][0]);
      const bx = Math.min(ax + 1, last[0]), by = Math.min(ay + 1, last[1]);
      // Integer-coordinate sample() is the unchanged hierarchy's exact raw
      // posting lookup (all interpolation weights are zero or one).
      const post = (x, y) => {
        const v = source.hierarchy.sample(x, y);
        check(Number.isFinite(v) && Math.fround(v) === v && v >= samples[0] && v <= samples[1], 'raw posting in source extrema required');
        return f32Input(v);
      };
      const rowA = f32Mix(post(ax, ay), post(bx, ay), fx);
      const rowB = f32Mix(post(ax, by), post(bx, by), fx);
      height = f32Mix(rowA, rowB, fy);
    } else {
      const row = f32Mix(samples, samples, fx);
      height = f32Mix(row, row, fy);
    }
    const weights = inside.map((a, i) => {
      const opposite = f32Sub([last[i], last[i]], a);
      const edge = [Math.min(a[0], opposite[0]), Math.min(a[1], opposite[1])];
      return f32Smoothstep([0, 0], f32Input(source.frame[15]), edge);
    });
    let weight = f32Mul(weights[0], weights[1]);
    if (outsidePossible) { height = includeZero(height); weight = includeZero(weight); }
    return result({ height, weight, outsidePossible, outsideOnly: false, rectangle,
      sourceRange: { minimum: sourceRange.minimum, maximum: sourceRange.maximum,
        scope: sourceRange.scope, visitedNodes: sourceRange.visitedNodes, sampleReads: sourceRange.sampleReads },
      fraction: { x: fx, y: fy }, singleCell: oneCell });
  } catch (error) {
    if (!/^(Relief F32 (ops|blend):|F64 interval overflow|No finite outward F32 interval)/.test(error.message)) throw error;
    return result({ height: null, weight: null, outsidePossible, outsideOnly: false, rectangle,
      sourceRange: null, fraction: null }, error.message);
  }
}
