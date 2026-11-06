// QA-only operation-tree enclosure of canonical pointHeightCoordinate.
// Not a field bound, source-sample certificate, or production rejection rule.
import { f32Input, f32Add, f32Sub, f32Mul, f32Div, f32Sqrt, f32Dot3 } from './relief-f32-ops.mjs';
import { reliefF32Atan2PositiveX } from './relief-atan2-envelope.mjs';

const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

export function boundReliefPointCoordinateF32(frame, box) {
  if (!(frame instanceof Float32Array || Array.isArray(frame) && Object.isFrozen(frame))
      || frame.length !== 32 || typeof SharedArrayBuffer !== 'undefined' && frame.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Expected owned F32 frame or frozen snapshot');
  }
  const f = Array.from(frame);
  if (!f.every(v => Number.isFinite(v) && Math.fround(v) === v)) throw TypeError('Finite F32 frame required');
  if (!box || !['minimum', 'maximum'].every(k => Array.isArray(box[k]) && box[k].length === 3
      && box[k].every(v => Number.isFinite(v) && Math.fround(v) === v))
      || box.minimum.some((v, i) => v > box.maximum[i])) throw TypeError('Ordered F32 position box required');
  const result = (coordinate, reason, intermediates) => freeze({
    coordinate, reason, intermediates, operationTreeSupported: coordinate !== null,
    arbitraryReassociationSupported: false, mappingCertificate: false,
    portableWgslCertificate: false, fieldCertificate: false, canRejectRay: false, performanceAccepted: false,
  });
  const intermediate = {};
  try {
    const scalar = i => f32Input(f[i]);
    const q = box.minimum.map((v, i) => f32Sub([v, box.maximum[i]], scalar(i)));
    const dot = offset => f32Dot3(q, [0, 1, 2].map(i => scalar(offset + i)));
    const x = dot(4), y = dot(8), z = f32Add(scalar(3), dot(12));
    const s = scalar(20), c = scalar(21);
    const h = f32Sub(f32Mul(c, z), f32Mul(s, y));
    Object.assign(intermediate, { q, x, y, z, h });
    if (h[0] <= 0) return result(null, 'Nonpositive or uncertain horizontal horizon', intermediate);
    const xx = f32Mul(x, x);
    const correction = f32Div(xx, f32Add(f32Sqrt(f32Add(f32Mul(h, h), xx)), h));
    const latitudeY = f32Sub(y, f32Mul(s, correction));
    const latitudeX = f32Add(z, f32Mul(c, correction));
    Object.assign(intermediate, { correction, latitudeY, latitudeX });
    const longitude = reliefF32Atan2PositiveX(x, h);
    const latitude = reliefF32Atan2PositiveX(latitudeY, latitudeX);
    Object.assign(intermediate, { longitude, latitude });
    const coordinate = {
      x: f32Add(scalar(16), f32Mul(longitude, scalar(18))),
      y: f32Add(scalar(17), f32Mul(latitude, scalar(19))),
    };
    return result(coordinate, null, intermediate);
  } catch (error) {
    // Unsupported arithmetic domains remain unresolved, never clearance.
    if (!/^(Relief F32 ops: unsupported|Relief atan2 envelope:)/.test(error.message)) throw error;
    return result(null, error.message, intermediate);
  }
}
