import * as f from './f32-coordinate-interval.mjs';
import {boundHeightF32Envelope} from './height-f32-envelope.mjs';

const zero = Object.freeze({min: 0, max: 0}), one = Object.freeze({min: 1, max: 1});
const finiteBounds = b => b && Number.isFinite(b.min) && Number.isFinite(b.max) && b.min <= b.max;
const physical = b => finiteBounds(b) && b.min >= -12000 && b.max <= 12000;
const point = x => f.interval(x, x);
const unknown = reason => Object.freeze({status: 'unknown', reason, gpuCertified: false});
const fail = reason => { throw RangeError(reason); };

function gridAPI(grid, periodicX, maxWidth, maxHeight, exact = false) {
  return grid && Object.isFrozen(grid) && typeof grid.query === 'function'
    && grid.periodicX === periodicX && Object.isFrozen(grid.global) && finiteBounds(grid.global)
    && Number.isSafeInteger(grid.width) && Number.isSafeInteger(grid.height)
    && (exact ? grid.width === maxWidth && grid.height === maxHeight
      : grid.width >= 2 && grid.width <= maxWidth && grid.height >= 2 && grid.height <= maxHeight);
}

function mix(parent, actor, weight = one) {
  const result = boundHeightF32Envelope({parent, actor, camera: zero,
    actorWeight: [weight.min, weight.max], cameraWeight: [0, 0], actorMask: [0, 0]});
  const height = Object.freeze({min: result.min, max: result.max});
  if (!physical(height)) fail('Rounded parent/fine height exceeds physical model');
  return height;
}

function axisWeight(coordinate) {
  const opposite = f.sub(point(10), coordinate);
  const edge = f.interval(Math.min(coordinate.min, opposite.min), Math.min(coordinate.max, opposite.max));
  const quotient = f.div(edge, point(.5));
  if (quotient.min >= 1) return one;
  if (quotient.max <= 0) return zero;
  const t = f.interval(Math.max(0, quotient.min), Math.min(1, quotient.max));
  return f.mul(f.mul(t, t), f.sub(point(3), f.mul(point(2), t)));
}

/** CPU candidate for v1 globalReliefPrimaryHeight, NOT v2 secondary fine detail.
 * Requires certified parent coordinates, periodic parent texels, and optional
 * single 602x602 fine tile. Pole metadata is validated but polar rawY branches
 * remain UNKNOWN. Coordinate certificates/texel indices must match the grid.
 * Every row and final interpolation uses the scalar rounded mix model; heights
 * leaving its physical [-12000,12000] domain fail closed, never get clipped.
 * Fine wrap requires one certified rounded floor; support crossings and weight
 * overshoot are UNKNOWN. Only canonical clamp endpoints preserve exact 0/1;
 * final smoothstep/product intervals are never clipped to force admission.
 * This is not a full field, geographic, compiler, ray or runtime certificate.
 */
export function boundParentGridHeight({parentGrid, fineGrid = null, coordinates, fineTile = null,
  northPole, southPole} = {}) {
  if (!gridAPI(parentGrid, true, 4320, 2160)
    || ![northPole, southPole].every(v => Number.isFinite(v) && Math.fround(v) === v && v >= -12000 && v <= 12000)
    || (fineGrid === null) !== (fineTile === null)
    || fineGrid !== null && (!gridAPI(fineGrid, false, 602, 602, true)
      || !Array.isArray(fineTile) || fineTile.length !== 2 || !Array.from(fineTile).every(Number.isInteger)
      || fineTile[0] < 0 || fineTile[0] > 71 || fineTile[1] < 1 || fineTile[1] > 33))
    throw RangeError('Immutable parent/fine grids, producer tile ABI and physical F32 poles required');
  if (coordinates?.status === 'unknown') return unknown('Parent coordinates unknown: ' + (coordinates.reason ?? 'unsupported'));
  if (coordinates?.status !== 'bounded'
    || !['x', 'rawY', 'y', 'latitude', 'longitude'].every(name => finiteBounds(coordinates[name])))
    throw RangeError('Bounded finite parent coordinate intervals required');
  try {
    const values = Object.fromEntries(['x', 'rawY', 'y', 'latitude', 'longitude']
      .map(name => [name, f.interval(coordinates[name].min, coordinates[name].max)]));
    const {x, rawY, y, latitude, longitude} = values;
    if (rawY.min < 0 || rawY.max > parentGrid.height - 1) return unknown('Parent polar branch or crossing unsupported');
    if (y.min !== rawY.min || y.max !== rawY.max) return unknown('Clamped parent Y certificate mismatch');
    const rectangle = (cx, cy) => ({x0: Math.floor(cx.min), x1: Math.floor(cx.max) + 2,
      y0: Math.floor(cy.min), y1: Math.floor(cy.max) + 2});
    const rect = rectangle(x, y);
    if (!Object.values(rect).every(Number.isSafeInteger) || !coordinates.texels
      || !Object.entries(rect).every(([key, value]) => coordinates.texels[key] === value)
      || rect.x0 < -(2 ** 31) || rect.x1 > 2 ** 31)
      return unknown('Parent texel certificate or source i32 range mismatch');
    let nodesVisited = 0;
    const result = height => Object.freeze({status: 'bounded', height, nodesVisited, gpuCertified: false});
    function bilinear(grid, box) {
      const raw = grid.query(box);
      if (!physical(raw) || !Number.isSafeInteger(raw.nodesVisited) || raw.nodesVisited < 1
        || raw.min < grid.global.min || raw.max > grid.global.max) fail('Unsupported queried height/grid result');
      nodesVisited += raw.nodesVisited;
      // One raw union encloses both source rows; independent [0,1] fractions
      // conservatively include every row-weighted and final-weighted result.
      const row = mix(raw, raw, {min: 0, max: 1});
      return mix(row, row, {min: 0, max: 1});
    }
    const coarse = bilinear(parentGrid, rect);
    if (fineGrid === null) return result(coarse);
    const eastBeforeWrap = f.sub(f.add(longitude, point(180)), f.mul(point(fineTile[0]), point(5)));
    const quotient = f.div(eastBeforeWrap, point(360));
    const wrap = Math.floor(quotient.min);
    if (wrap !== Math.floor(quotient.max) || !Number.isSafeInteger(wrap) || Math.fround(wrap) !== wrap)
      return unknown('Fine longitude wrap floor uncertain');
    const east = f.sub(eastBeforeWrap, f.mul(point(360), point(wrap)));
    const north = f.sub(f.sub(point(90), f.mul(point(fineTile[1]), point(5))), latitude);
    if (east.max <= 0 || east.min >= 10 || north.max <= 0 || north.min >= 10) return result(coarse);
    if (east.min <= 0 || east.max >= 10 || north.min <= 0 || north.max >= 10)
      return unknown('Fine support boundary crossing');
    const wx = axisWeight(east), wy = axisWeight(north);
    const weight = wx === zero || wy === zero ? zero : wx === one && wy === one ? one : f.mul(wx, wy);
    if (weight.max <= 0) return result(coarse);
    if (weight.min < 0 || weight.max > 1) return unknown('Fine smoothstep weight outside scalar composition domain');
    const cellX = f.add(f.mul(east, point(60)), point(.5));
    const cellY = f.add(f.mul(north, point(60)), point(.5));
    const fineRect = rectangle(cellX, cellY);
    if (!Object.values(fineRect).every(Number.isSafeInteger) || fineRect.x0 < 0 || fineRect.y0 < 0
      || fineRect.x1 > 602 || fineRect.y1 > 602) return unknown('Fine bilinear neighbors outside tile ABI');
    const fine = bilinear(fineGrid, fineRect);
    // Weight intervals touching zero include the original weight<=0 coarse
    // branch. The rounded mixed interval expands to include coarse at a=0.
    return result(mix(coarse, fine, weight));
  } catch (error) {
    if (error instanceof RangeError) return unknown(error.message);
    throw error;
  }
}
