import * as f from './f32-coordinate-interval.mjs';
import {boundFiniteParentLongitude} from './parent-finite-longitude-envelope.mjs';

const point = value => f.interval(value, value);
const finiteF32 = value => Number.isFinite(value) && Math.fround(value) === value;
const vector = value => Array.isArray(value) && value.length === 3 && Array.from(value).every(finiteF32);
const unknown = reason => Object.freeze({status: 'unknown', reason, gpuCertified: false});
const fixedNormalSign = value => value.min >= 2 ** -126 || value.max <= -(2 ** -126);
const degrees = point(Math.fround(57.295779513082322865));

function normalize(value) {
  const squared = f.dot3(value, value);
  const length = f.sqrt(f.interval(Math.max(0, squared.min), Math.max(0, squared.max)));
  return value.map(component => f.div(component, length));
}

function asin(value) {
  const square = f.mul(value, value);
  const root = f.sqrt(f.sub(point(1), f.interval(Math.max(0, square.min), square.max)));
  const inherited = f.atan2PositiveX(value, root);
  const lo = Math.asin(value.min), hi = Math.asin(value.max);
  // WORSE of the two accuracy contracts, not their intersection. Symmetrize
  // with the largest distance between inherited and real-asin intervals. This
  // intentionally includes input-span width rather than assuming correlated
  // endpoints identify the maximum inherited absolute error.
  const error = Math.max(6.81e-5, Math.abs(inherited.min - hi), Math.abs(inherited.max - lo));
  return f.add(f.interval(lo, hi), f.interval(-error, error));
}

/** CPU candidate for globalReliefDirection -> globalReliefLatLon -> coarse ERP.
 * finiteLongitude explicitly targets the OFF parent quotient source policy;
 * it does not broaden canonical atan2 accuracy near zero.
 * Actual F32 vectors/radius/height, finite segment, positive normalized Z and
 * fixed-normal-sign X/Y only. Nonpolar |Y|<=.99 keeps the inherited asin root
 * and atan2 denominator in supported domains. Unsupported cases are UNKNOWN.
 * Normalize uses vector/length, with unchanged bounded primitive models.
 * WGSL 2026-11-06 section 15.7.4.1 (asin worse-of and degrees multiplication):
 * https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy
 * The 57.295779513082322865 factor is rounded to F32 before multiplication.
 * Host Math.asin corners use F64 approximations plus primitive outward margins.
 * Longitude wrap is admitted only when its rounded quotient certifies floor=0.
 * Returned texels include bilinear neighbors; rawY and clamped Y are distinct.
 * No height/polar interpolation, seam coverage, whole-compiler or ray certificate.
 */
export function boundParentRayCoordinates({cameraPosition, bodyCenter, bodyRadius, cameraHeight,
  origin, direction, t0, t1, width, height,finiteLongitude=false} = {}) {
  if(typeof finiteLongitude!=='boolean')throw TypeError('Finite parent longitude policy must be boolean');
  if (![cameraPosition, bodyCenter, origin, direction].every(vector)
    || !finiteF32(bodyRadius) || bodyRadius < 1e5 || bodyRadius > 1e8
    || !finiteF32(cameraHeight) || cameraHeight < -12000 || cameraHeight > 1e7
    || ![t0, t1].every(Number.isFinite) || t0 < 0 || t1 < t0 || t1 > 1e7
    || !Number.isSafeInteger(width) || width < 2 || width > 4320
    || !Number.isSafeInteger(height) || height < 2 || height > 2160)
    throw RangeError('Actual F32 parent camera/ray, ordered segment and ERP dimensions required');
  try {
    const up = normalize(cameraPosition.map((v, i) => f.sub(point(v), point(bodyCenter[i]))));
    const t = f.interval(t0, t1), radiusHeight = f.add(point(bodyRadius), point(cameraHeight));
    const position = origin.map((v, i) => f.add(point(v), f.mul(point(direction[i]), t)));
    const d = position.map((v, i) => f.sub(v, point(cameraPosition[i])));
    const dir = normalize(up.map((v, i) => f.add(f.mul(v, radiusHeight), d[i])));
    if (dir[2].min < 2 ** -126 || !finiteLongitude&&!fixedNormalSign(dir[0]) || !fixedNormalSign(dir[1]))
      return Object.freeze({...unknown('Parent direction requires positive normal Z and fixed normal X/Y signs'),
        directionBounds:Object.freeze(dir.map(value=>Object.freeze({...value}))),
        failedAxes:Object.freeze([...(dir[2].min < 2 ** -126?['positiveZ']:[]),
          ...(!finiteLongitude&&!fixedNormalSign(dir[0])?['fixedX']:[]),...(!fixedNormalSign(dir[1])?['fixedY']:[])])});
    const dy = f.interval(Math.max(-1, Math.min(1, dir[1].min)), Math.max(-1, Math.min(1, dir[1].max)));
    if (dy.min < -.99 || dy.max > .99) return unknown('Parent latitude outside supported nonpolar domain');
    const latitude = f.mul(asin(dy), degrees);
    const longitude = f.mul((finiteLongitude?boundFiniteParentLongitude:f.atan2PositiveX)(dir[0], dir[2]), degrees);
    const lonN = f.add(longitude, point(180)), quotient = f.div(lonN, point(360));
    if (Math.floor(quotient.min) !== 0 || Math.floor(quotient.max) !== 0)
      return unknown('Parent longitude wrap floor is not certified zero');
    const wrapped = f.sub(lonN, f.mul(point(360), point(0)));
    if (wrapped.min < 0) return unknown('Parent longitude correction branch is not certified inactive');
    const x = f.sub(f.mul(f.div(wrapped, point(360)), point(width)), point(.5));
    const rawY = f.sub(f.mul(f.div(f.sub(point(90), latitude), point(180)), point(height)), point(.5));
    const clampY = value => Math.max(0, Math.min(height - 1, value));
    const y = f.interval(clampY(rawY.min), clampY(rawY.max));
    const texels = {x0: Math.floor(x.min), x1: Math.floor(x.max) + 2,
      y0: Math.floor(y.min), y1: Math.floor(y.max) + 2};
    if (!Object.values(texels).every(Number.isSafeInteger)) return unknown('Parent texel rectangle exceeds safe integer range');
    return Object.freeze({status: 'bounded', latitude, longitude, x, rawY, y,
      ...(finiteLongitude?{longitudePolicy:'finite-quotient-v1'}:{}),
      texels: Object.freeze(texels), gpuCertified: false});
  } catch (error) {
    if (error instanceof RangeError) return unknown(error.message);
    throw error;
  }
}
