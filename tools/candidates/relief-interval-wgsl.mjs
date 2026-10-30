// Empirical GPU enclosure diagnostics only, not a portable floating-point proof,
// projection certificate, solver installation, or permission to skip a ray step.
export const RELIEF_INTERVAL_WGSL = `
const reliefRangeMinNormal: f32 = 1.1754943508222875e-38;
const reliefRangeInvalid: vec2f = vec2f(-1e30, 1e30);

fn reliefRangeValid(a: vec2f) -> bool {
  return all(a == a) && all(abs(a) < vec2f(1e29)) && a.x <= a.y;
}

fn reliefRangeNeighbor(value: f32, count: u32, upward: bool) -> f32 {
  // Handle zero/subnormals before integer stepping can cross the sign boundary.
  if (abs(value) < reliefRangeMinNormal) {
    return select(-reliefRangeMinNormal, reliefRangeMinNormal, upward);
  }
  let bits = bitcast<u32>(value);
  if ((value > 0.0) == upward) { return bitcast<f32>(bits + count); }
  return bitcast<f32>(bits - count);
}

fn reliefRangePad(low: f32, high: f32, ulps: u32) -> vec2f {
  let a = vec2f(low, high);
  if (!reliefRangeValid(a) || ulps > 65536u) { return reliefRangeInvalid; }
  var lo = reliefRangeNeighbor(a.x, ulps, false);
  var hi = reliefRangeNeighbor(a.y, ulps, true);
  if (abs(lo) < reliefRangeMinNormal) { lo = -reliefRangeMinNormal; }
  if (abs(hi) < reliefRangeMinNormal) { hi = reliefRangeMinNormal; }
  let result = vec2f(lo, hi);
  if (!reliefRangeValid(result)) { return reliefRangeInvalid; }
  return result;
}

fn reliefRangeScalar(value: f32) -> vec2f {
  if (!reliefRangeValid(vec2f(value))) { return reliefRangeInvalid; }
  if (abs(value) < reliefRangeMinNormal) {
    return vec2f(-reliefRangeMinNormal, reliefRangeMinNormal);
  }
  return vec2f(value);
}

fn reliefRangeFtz(a: vec2f) -> vec2f {
  if (!reliefRangeValid(a)) { return reliefRangeInvalid; }
  var lo = a.x; var hi = a.y;
  if (abs(lo) < reliefRangeMinNormal) { lo = -reliefRangeMinNormal; }
  if (abs(hi) < reliefRangeMinNormal) { hi = reliefRangeMinNormal; }
  return vec2f(lo, hi);
}

fn reliefRangeAdd(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  return reliefRangePad(a.x + b.x, a.y + b.y, 4u);
}

fn reliefRangeSub(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  return reliefRangePad(a.x - b.y, a.y - b.x, 4u);
}

fn reliefRangeMul(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  let aa = max(abs(a.x), abs(a.y));
  let bb = max(abs(b.x), abs(b.y));
  // Reject well before overflow; do not form an overflowing test product.
  if (aa > 1.0 && bb > 1e28 / aa) { return reliefRangeInvalid; }
  let p = vec4f(a.x * b.x, a.x * b.y, a.y * b.x, a.y * b.y);
  return reliefRangePad(min(min(p.x, p.y), min(p.z, p.w)),
    max(max(p.x, p.y), max(p.z, p.w)), 4u);
}

fn reliefRangeDiv(aInput: vec2f, bInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput); let b = reliefRangeFtz(bInput);
  if (!reliefRangeValid(a) || !reliefRangeValid(b)) { return reliefRangeInvalid; }
  if (!(b.x >= reliefRangeMinNormal || b.y <= -reliefRangeMinNormal)) { return reliefRangeInvalid; }
  let smallest = min(abs(b.x), abs(b.y));
  let largest = max(abs(a.x), abs(a.y));
  if (smallest < 1.0 && largest > 1e28 * smallest) { return reliefRangeInvalid; }
  let p = vec4f(a.x / b.x, a.x / b.y, a.y / b.x, a.y / b.y);
  return reliefRangePad(min(min(p.x, p.y), min(p.z, p.w)),
    max(max(p.x, p.y), max(p.z, p.w)), 4u);
}

fn reliefRangeSquare(aInput: vec2f) -> vec2f {
  let a = reliefRangeFtz(aInput);
  if (!reliefRangeValid(a) || max(abs(a.x), abs(a.y)) > 1e14) { return reliefRangeInvalid; }
  var lo = min(a.x * a.x, a.y * a.y);
  if (a.x <= 0.0 && a.y >= 0.0) { lo = 0.0; }
  let result = reliefRangePad(lo, max(a.x * a.x, a.y * a.y), 4u);
  if (!reliefRangeValid(result)) { return reliefRangeInvalid; }
  return vec2f(max(0.0, result.x), result.y);
}

fn reliefRangeSqrt(a: vec2f) -> vec2f {
  if (!reliefRangeValid(a) || a.x < 0.0) { return reliefRangeInvalid; }
  var lo = 0.0;
  var hi = 0.0;
  if (a.x >= reliefRangeMinNormal) { lo = sqrt(a.x); }
  if (a.y > 0.0) { hi = sqrt(max(a.y, reliefRangeMinNormal)); }
  let result = reliefRangePad(lo, hi, 16u);
  if (!reliefRangeValid(result)) { return reliefRangeInvalid; }
  return vec2f(max(0.0, result.x), result.y);
}

fn reliefRangeAtan2(y: vec2f, x: vec2f) -> vec2f {
  if (!reliefRangeValid(y) || !reliefRangeValid(x)) { return reliefRangeInvalid; }
  if (!(x.x > reliefRangeMinNormal)
    || !(y.x >= reliefRangeMinNormal || y.y <= -reliefRangeMinNormal)) { return reliefRangeInvalid; }
  let p = vec4f(atan2(y.x, x.x), atan2(y.x, x.y), atan2(y.y, x.x), atan2(y.y, x.y));
  // Empirical endpoint envelope, not a proof of interior or relaxed evaluation.
  return reliefRangePad(min(min(p.x, p.y), min(p.z, p.w)),
    max(max(p.x, p.y), max(p.z, p.w)), 16384u);
}
`;
