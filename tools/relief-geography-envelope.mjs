// QA operation-tree mapping only; unsupported axes/poles remain unresolved.
import { f32Input, f32Add, f32Sub, f32Mul } from './relief-f32-ops.mjs';
import { f32Normalize3, f32AsinInterior } from './relief-geographic-ops.mjs';
import { reliefF32Atan2PositiveX } from './relief-atan2-envelope.mjs';
import { nextDown, nextUp, outwardF32 } from './composed-height-interval.mjs';

const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const vector = x => Array.isArray(x) && x.length === 3 && Array.from(x).every(v => Number.isFinite(v) && Math.fround(v) === v);
const degreeScale = outwardF32([nextDown(57.295779513082322865), nextUp(57.295779513082322865)]);
export function boundReliefGeographyF32(frame, box) {
  if (!frame || !vector(frame.cameraPosition) || !vector(frame.bodyCenter)
      || ![frame.radius, frame.cameraHeight].every(v => Number.isFinite(v) && Math.fround(v) === v)
      || frame.radius <= 0 || !box || !vector(box.minimum) || !vector(box.maximum)
      || box.minimum.some((v, i) => v > box.maximum[i])) throw TypeError('F32 body/camera frame and ordered position box required');
  const result = (values, reason = null) => freeze({ ...values, reason, operationTreeSupported: reason === null,
    arbitraryReassociationSupported: false, mappingCertificate: false, portableWgslCertificate: false,
    fieldCertificate: false, canRejectRay: false, performanceAccepted: false });
  try {
    const camera = frame.cameraPosition.map(f32Input), center = frame.bodyCenter.map(f32Input);
    const up = f32Normalize3(camera.map((a, i) => f32Sub(a, center[i])));
    const height = f32Add(f32Input(frame.radius), f32Input(frame.cameraHeight));
    const d = box.minimum.map((v, i) => f32Sub([v, box.maximum[i]], camera[i]));
    const bodyPosition = up.map((a, i) => f32Add(f32Mul(a, height), d[i]));
    const direction = f32Normalize3(bodyPosition);
    const clampedY = direction[1].map(v => Math.max(-1, Math.min(1, v)));
    const latitude = f32Mul(f32AsinInterior(clampedY), degreeScale);
    const longitude = f32Mul(reliefF32Atan2PositiveX(direction[0], direction[2]), degreeScale);
    return result({ latitude, longitude, direction });
  } catch (error) {
    if (!/^(Relief (F32|geographic|atan2)|No finite outward F32 interval|F64 interval overflow)/.test(error.message)) throw error;
    return result({ latitude: null, longitude: null, direction: null }, error.message);
  }
}
