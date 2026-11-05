// WGSL 2026-10-26 section 15.7.4.1, f32 atan2: 4096 ULP in its normal-input domain.
// Intrinsic-only allowance: this does NOT enclose arithmetic that produced x/y,
// frame projection, interpolation, a derivative, or a skipped ray prefix.
const MIN_NORMAL = 2 ** -126;
const MAX_ARGUMENT_X = 2 ** 126;
const words = new DataView(new ArrayBuffer(4));

function range(value) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite) || value[0] > value[1]) {
    throw TypeError('Ordered finite argument interval required');
  }
}

export function pointAtan2IntrinsicAllowance(y, x, gridScale) {
  range(y); range(x);
  if (!(Number.isFinite(gridScale) && gridScale >= MIN_NORMAL && gridScale <= 1e9)) {
    throw TypeError('Finite normal positive point grid scale <=1e9 required');
  }
  if (x[0] < MIN_NORMAL || x[1] > MAX_ARGUMENT_X || (y[0] <= 0 && y[1] >= 0)
      || Math.min(Math.abs(y[0]), Math.abs(y[1])) < MIN_NORMAL
      || Math.max(Math.abs(y[0]), Math.abs(y[1])) > 3.4028234663852886e38) return null;

  // For positive x, |atan2(y,x)| <= min(|y|/x, pi/2) < min(|y|/x, 2).
  // The ratio cannot under/overflow f64 in the admitted f32 argument domain.
  // Inflate the rounded f64 division before choosing the f32 binade.
  const magnitude = Math.min(2, Math.max(Math.abs(y[0]), Math.abs(y[1])) / x[0] * (1 + 4 * Number.EPSILON));
  words.setFloat32(0, magnitude);
  let bits = words.getUint32(0);
  // One positive f32 successor covers downward endpoint rounding/binade edges.
  bits++;
  const exponent = bits >>> 23;
  const ulpUpper = exponent === 0 ? 2 ** -149 : 2 ** (exponent - 127 - 23);
  // Flush-to-zero is permitted; do not silently assume gradual GPU underflow.
  const radians = 4096 * ulpUpper + MIN_NORMAL;
  return Object.freeze({ angleMagnitudeUpper: magnitude, ulpUpper,
    intrinsicRadians: radians, intrinsicCells: radians * gridScale * (1 + 4 * Number.EPSILON) });
}
