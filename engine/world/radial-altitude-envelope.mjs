import * as f from './f32-coordinate-interval.mjs';
import {boundAffineRayVertical} from './affine-ray-vertical-envelope.mjs';

const point = value => f.interval(value, value);
const finiteF32 = value => Number.isFinite(value) && Math.fround(value) === value;
const vector = value => Array.isArray(value) && value.length === 3 && Array.from(value).every(finiteF32);
const nonnegative = value => f.interval(Math.max(0, value.min), Math.max(0, value.max));
const unknown = reason => Object.freeze({status: 'unknown', reason, gpuCertified: false});

/** CPU candidate for the captured globalReliefRadialAltitude expression.
 * Vectors, radius and cameraHeight must be actual uploaded F32 values. Segment
 * endpoints may be F64; interval construction encloses their F32 rounding.
 * normalize is modeled as vector/sqrt(dot(vector,vector)); dot helpers retain
 * their bounded reassociation/FMA model. Repeated-square/self-dot nonnegative
 * narrowing relies on repeated operands in this source graph only.
 * Unsupported normalization, roots, division or overflow return unknown, not
 * an altitude or miss. No alternate distance-minus-radius formula is used.
 * This neither certifies upstream camera metadata nor geographic/height fields,
 * whole-compiler behavior, completed rays, or runtime visibility. No registration.
 */
export function boundRadialAltitude({cameraPosition, bodyCenter, bodyRadius, cameraHeight,
  origin, direction, t0, t1, affineVertical=false} = {}) {
  if(typeof affineVertical!=='boolean')throw TypeError('Affine vertical policy must be boolean');
  if (![cameraPosition, bodyCenter, origin, direction].every(vector)
    || !finiteF32(bodyRadius) || bodyRadius < 1e5 || bodyRadius > 1e8
    || !finiteF32(cameraHeight) || cameraHeight < -12000 || cameraHeight > 1e7
    || ![t0, t1].every(Number.isFinite) || t0 < 0 || t1 < t0 || t1 > 1e7)
    throw RangeError('Actual F32 camera/body/ray values and supported ordered segment required');
  try {
    const radius = point(bodyRadius), t = f.interval(t0, t1);
    const radial = cameraPosition.map((v, i) => f.sub(point(v), point(bodyCenter[i])));
    const radialLength = f.sqrt(nonnegative(f.dot3(radial, radial)));
    const up = radial.map(v => f.div(v, radialLength));
    const position = origin.map((v, i) => f.add(point(v), f.mul(point(direction[i]), t)));
    const d = position.map((v, i) => f.sub(v, point(cameraPosition[i])));
    const vertical = affineVertical
      ? boundAffineRayVertical({origin,direction,cameraPosition,up,t0,t1}).vertical
      : f.dot3(d, up);
    const tangent = d.map((v, i) => f.sub(v, f.mul(up[i], vertical)));
    const camH = f.add(point(cameraHeight), vertical);
    const tt = nonnegative(f.dot3(tangent, tangent));
    const numerator = f.add(f.mul(camH, f.add(f.mul(point(2), radius), camH)), tt);
    const rPlusH = f.add(radius, camH);
    const square = nonnegative(f.mul(rPlusH, rPlusH));
    const root = f.sqrt(f.add(square, tt));
    const altitude = f.div(numerator, f.add(root, radius));
    return Object.freeze({status: 'bounded', altitude, gpuCertified: false});
  } catch (error) {
    if (error instanceof RangeError) return unknown(error.message);
    throw error;
  }
}
