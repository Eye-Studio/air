// Explicit candidate math, not enabled by the ordinary shader factory.
export const POINT_ANGLE_LIMIT = 1 / 16;
export function pointAnglePolynomial(r) {
  const z = r * r;
  return r * (1 + z * (-0.3333333432674408 + z * (0.20000000298023224 + z * -0.1428571492433548)));
}
export const pointAngleMathWGSL = `
fn pointBoundedAtan2(y: f32, x: f32) -> f32 {
  if (x > 1.0e-20 && x < 1.0e20 && abs(y) <= x * 0.0625) {
    if (y == 0.0) { return 0.0; }
    let r = y / x;
    let z = r * r;
    return r * (1.0 + z * (-0.3333333432674408 + z * (0.20000000298023224 + z * -0.1428571492433548)));
  }
  return atan2(y, x);
}
`;
