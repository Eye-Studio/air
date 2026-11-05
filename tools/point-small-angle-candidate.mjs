import { createHash } from 'node:crypto';

const pin = '4d891cc932670dfb3b16fb77608249fd586c8bbda06323618f89c306bb6c62b5';
export const POINT_SMALL_ANGLE_WGSL = `fn pointHeightSmallAngle(y: f32, x: f32) -> f32 {
  if (x >= 8.673617379884035e-19 && x <= 1.152921504606847e18
      && (y == 0.0 || abs(y) >= 1.1754943508222875e-38) && abs(y) <= x * 0.03125) {
    let r = y / x;
    let s = r * r;
    return r * (1.0 + s * (-0.3333333333333333 + s * (0.2 + s * (-0.14285714285714285))));
  }
  return atan2(y, x);
}
`;

/** Tools-only coordinate arithmetic candidate. Never changes a production factory. */
export function applyPointSmallAngle(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || source.includes('pointHeightSmallAngle')) {
    throw TypeError('Fresh canonical point source and function range required');
  }
  const range = functionRange(source, 'pointHeightCoordinate');
  if (!range || source.slice(range.start, range.end) !== range.text
      || createHash('sha256').update(range.text).digest('hex') !== pin) throw Error('Point coordinate source drift');
  const before = ['atan2(x, h)', 'atan2(y - s * correction, z + c * correction)'];
  let body = range.text;
  for (const expression of before) {
    if (body.split(expression).length !== 2) throw Error('Point angle call drift');
    body = body.replace(expression, expression.replace('atan2', 'pointHeightSmallAngle'));
  }
  return source.slice(0, range.start) + POINT_SMALL_ANGLE_WGSL + body + source.slice(range.end);
}

/** Round-to-nearest, non-fused f32 arithmetic screen; NOT a GPU emulator/oracle. */
export function pointSmallAngleCpu(y, x) {
  const f = Math.fround; y = f(y); x = f(x);
  const eligible = x >= 2 ** -60 && x <= 2 ** 60
    && (y === 0 || Math.abs(y) >= 2 ** -126) && Math.abs(y) <= f(x * .03125);
  if (!eligible) return { eligible: false, value: Math.atan2(y, x), allowance: null };
  const r = f(y / x), s = f(r * r);
  const inner = f(f(.2) + f(s * f(-1 / 7)));
  const middle = f(f(-1 / 3) + f(s * inner));
  const value = f(r * f(1 + f(s * middle)));
  const q = y / x;
  // Alternating-series tail plus a deliberately loose arithmetic screen.
  // Source-wide/fused/backend certification is a separate acceptance gate.
  const allowance = Math.abs(q) ** 9 / 9 + 64 * 2 ** -24 * Math.abs(q) + 64 * 2 ** -126;
  return { eligible: true, value, allowance };
}
