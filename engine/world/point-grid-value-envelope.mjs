import * as f from './f32-coordinate-interval.mjs';
import {boundHeightF32Envelope} from './height-f32-envelope.mjs';

const zero = Object.freeze({min: 0, max: 0});
const one = Object.freeze({min: 1, max: 1});
const finiteBounds = b => b && Number.isFinite(b.min) && Number.isFinite(b.max) && b.min <= b.max;
const physical = b => finiteBounds(b) && b.min >= -12000 && b.max <= 12000;
const unknown = reason => Object.freeze({status: 'unknown', reason, gpuCertified: false});

function mixBounds(raw) {
  const result = boundHeightF32Envelope({parent: raw, actor: raw, camera: zero,
    actorWeight: [0, 1], cameraWeight: [0, 0], actorMask: [0, 0]});
  return Object.freeze({min: result.min, max: result.max});
}

function axisWeight(coordinate, last, blendCells) {
  const opposite = f.sub(f.interval(last, last), coordinate);
  const edge = f.interval(Math.min(coordinate.min, opposite.min), Math.min(coordinate.max, opposite.max));
  const quotient = f.div(edge, f.interval(blendCells, blendCells));
  // Clamp is canonical smoothstep input clamping, not output clamping. At
  // constant 0/1 its source polynomial evaluates exactly, including FTZ.
  if (quotient.min >= 1) return one;
  if (quotient.max <= 0) return zero;
  const t = f.interval(Math.max(0, quotient.min), Math.min(1, quotient.max));
  return f.mul(f.mul(t, t), f.sub(f.interval(3, 3), f.mul(f.interval(2, 2), t)));
}

/** CPU candidate for pointHeightSample on an owned immutable texel envelope.
 * Requires dimensions 3..1025, clamped nonperiodic grids, and blendCells <=
 * min(width-1,height-1)/2, matching point-field producer policy. Rectangle
 * certification is checked against coordinate floors plus bilinear neighbors.
 * Support crossings remain UNKNOWN: do not mix absent height zero into a
 * naive height union. Weight output is never clamped after its polynomial.
 * Two conservative 64-event mix bounds enclose row and row-mix arithmetic;
 * if either intermediate leaves the scalar model's physical domain, fail closed.
 * This is not a geographic, whole-WGSL, visibility or runtime certificate.
 */
export function boundPointGridValues({grid, coordinates, blendCells} = {}) {
  if (!grid || !Object.isFrozen(grid) || typeof grid.query !== 'function'
    || ![grid.width, grid.height].every(n => Number.isSafeInteger(n) && n >= 3 && n <= 1025)
    || grid.periodicX !== false || !Object.isFrozen(grid.global) || !finiteBounds(grid.global)
    || !Number.isFinite(blendCells) || Math.fround(blendCells) !== blendCells || blendCells <= 0
    || blendCells > Math.min(grid.width - 1, grid.height - 1) / 2)
    throw RangeError('Immutable point grid and finite F32 producer-domain blend required');
  if (coordinates?.status === 'unknown') return unknown('Coordinate envelope unknown: ' + (coordinates.reason ?? 'unsupported'));
  if (coordinates?.status !== 'bounded' || !finiteBounds(coordinates.x) || !finiteBounds(coordinates.y))
    throw RangeError('Bounded finite coordinate intervals required');
  try {
    const x = f.interval(coordinates.x.min, coordinates.x.max), y = f.interval(coordinates.y.min, coordinates.y.max);
    const expected = {x0: Math.floor(x.min), y0: Math.floor(y.min), x1: Math.floor(x.max) + 2, y1: Math.floor(y.max) + 2};
    if (!Object.values(expected).every(Number.isSafeInteger) || !coordinates.texels
      || !Object.entries(expected).every(([key, value]) => coordinates.texels[key] === value))
      return unknown('Texel rectangle must match coordinate floors and bilinear neighbors');
    const lastX = grid.width - 1, lastY = grid.height - 1;
    if (x.max < 0 || x.min > lastX || y.max < 0 || y.min > lastY)
      return Object.freeze({status: 'bounded', height: zero, weight: zero,
        compositionAdmissible: true, nodesVisited: 0, gpuCertified: false});
    if (x.min < 0 || x.max > lastX || y.min < 0 || y.max > lastY)
      return unknown('Coordinate envelope crosses point-grid support boundary');
    const raw = grid.query(expected);
    if (!physical(raw) || !Number.isSafeInteger(raw.nodesVisited) || raw.nodesVisited < 1
      || raw.min < grid.global.min || raw.max > grid.global.max)
      return unknown('Unsupported queried height domain or grid result');
    const row = mixBounds(raw), height = mixBounds(row);
    if (!physical(height)) return unknown('Bilinear arithmetic envelope exceeds physical height model');
    const wx = axisWeight(x, lastX, blendCells), wy = axisWeight(y, lastY, blendCells);
    // Constant endpoint products are exact in the captured polynomial graph.
    const weight = wx === zero || wy === zero ? zero : wx === one && wy === one ? one : f.mul(wx, wy);
    return Object.freeze({status: 'bounded', height, weight,
      compositionAdmissible: weight.min >= 0 && weight.max <= 1,
      nodesVisited: raw.nodesVisited, gpuCertified: false});
  } catch (error) {
    if (error instanceof RangeError) return unknown(error.message);
    throw error;
  }
}
