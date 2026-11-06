// QA enclosure of globalReliefRadialAltitude's literal operation tree.
// Includes primitive rounding/FTZ and partial contraction envelopes, not arbitrary
// algebraic reassociation, a ray-diagonal model, or a physical terrain proof.
import { f32Input, f32Add, f32Sub, f32Mul, f32Div, f32Dot3, f32Sqrt } from './relief-f32-ops.mjs';
import { f32Normalize3 } from './relief-geographic-ops.mjs';

const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const scalar = x => Number.isFinite(x) && Math.fround(x) === x && Math.abs(x) <= 1e9;
const vector = x => Array.isArray(x) && x.length === 3 && Array.from(x).every(scalar);

export function boundReliefRadialBoxF32(frame, box) {
  if (!frame || !vector(frame.cameraPosition) || !vector(frame.bodyCenter)
    || !scalar(frame.radius) || frame.radius <= 12000 || !scalar(frame.cameraHeight)) {
    throw TypeError('Bounded F32 radial frame required');
  }
  if (!box || !vector(box.minimum) || !vector(box.maximum)
    || box.minimum.some((v, i) => v > box.maximum[i])) throw TypeError('Ordered bounded F32 position box required');
  const positionBox = { minimum: [...box.minimum], maximum: [...box.maximum] };
  const intermediates = {};
  const result = (radial, reason = null) => freeze({ radial, reason, positionBox, intermediates,
    qaOnly: true, operationTreeSupported: radial !== null, arbitraryReassociationSupported: false,
    rayParameterCorrelationRetained: false, canRejectRay: false, fieldCertificate: false,
    portableWgslCertificate: false, performanceAccepted: false });
  try {
    const R = f32Input(frame.radius), H = f32Input(frame.cameraHeight);
    const camera = frame.cameraPosition.map(f32Input);
    const up = f32Normalize3(camera.map((v, i) => f32Sub(v, f32Input(frame.bodyCenter[i]))));
    const d = positionBox.minimum.map((v, i) => f32Sub([v, positionBox.maximum[i]], camera[i]));
    const vertical = f32Dot3(d, up);
    const tangent = d.map((v, i) => f32Sub(v, f32Mul(up[i], vertical)));
    const h = f32Add(H, vertical), tt = f32Dot3(tangent, tangent);
    const twiceR = f32Mul([2, 2], R);
    const numerator = f32Add(f32Mul(h, f32Add(twiceR, h)), tt);
    const rPlusH = f32Add(R, h);
    const radicand = f32Add(f32Mul(rPlusH, rPlusH), tt);
    Object.assign(intermediates, { up, d, vertical, tangent, h, tt, numerator, radicand });
    const denominator = f32Add(f32Sqrt(radicand), R);
    intermediates.denominator = denominator;
    return result(f32Div(numerator, denominator));
  } catch (error) {
    if (!/^(Relief F32 ops: unsupported|Relief geographic ops: unsupported|No finite outward F32 interval|F64 interval overflow|Expected finite F64)/.test(error.message)) throw error;
    return result(null, error.message);
  }
}
