/** OFF portable WGSL arithmetic component; no bindings or runtime registration.
 * vec2f endpoints are finite normal/zero F32; (1,-1) is invalid. airIvPoint
 * admits raw subnormal bits by widening to normal/zero, including FTZ. Do not
 * pre-flush an uploaded value before passing its bits through this constructor.
 * Invalid intervals propagate, including through Hull; never interpret them as
 * empty geometry. All endpoint/reserve overflow fails closed.
 *
 * Add/Sub/Mul enclose both computed endpoint rounding and the modeled source
 * operation's adjacent-F32 rounding using four integer representable steps.
 * A computed zero may be a flushed near-min-normal result: widen to +/-normal
 * BEFORE stepping, not merely to tiny subnormal neighbors. Boundary crossings
 * into subnormals are widened again after stepping.
 * Div requires same-sign normal denominator endpoints <=2^126 in magnitude.
 * Sqrt requires positive normal inputs <=2^126. Their 128-step allowance is
 * deliberately larger than the combined endpoint/source accuracy allowance
 * (division 2.5ULP; sqrt inherits inverseSqrt 2ULP and division 2.5ULP).
 * These are declared finite operation models, not arbitrary WGSL certificates.
 *
 * Dot3 composes conservative products and all three binary-add groupings. Each
 * operation encloses exact intermediate values as well as allowed rounded/FTZ
 * values, so accurate FMA contraction is included for this 3-product/2-add
 * graph. No arbitrary rescaling, inserted cancelling terms, or unrelated dot
 * algorithm is admitted. An overflowing grouping makes the whole result
 * invalid, even if another grouping could finish. No transcendental contract,
 * geographic/coordinate coverage, continuous visibility, or GPU proof follows.
 */
export const f32IntervalCoreWgsl = `
fn airIvInvalid() -> vec2f { return vec2f(1.0, -1.0); }

fn airIvFinite(value: f32) -> bool {
  return (bitcast<u32>(value) & 0x7fffffffu) < 0x7f800000u;
}

fn airIvEndpoint(value: f32) -> bool {
  let magnitude = bitcast<u32>(value) & 0x7fffffffu;
  return magnitude == 0u || (magnitude >= 0x00800000u && magnitude < 0x7f800000u);
}

fn airIvValid(a: vec2f) -> bool {
  return airIvEndpoint(a.x) && airIvEndpoint(a.y) && a.x <= a.y;
}

fn airIvPoint(value: f32) -> vec2f {
  let bits = bitcast<u32>(value);
  let magnitude = bits & 0x7fffffffu;
  if (magnitude >= 0x7f800000u) { return airIvInvalid(); }
  if (magnitude > 0u && magnitude < 0x00800000u) {
    let normal = bitcast<f32>(0x00800000u);
    if ((bits & 0x80000000u) != 0u) { return vec2f(-normal, 0.0); }
    return vec2f(0.0, normal);
  }
  return vec2f(value);
}

fn airIvHull(a: vec2f, b: vec2f) -> vec2f {
  if (!airIvValid(a) || !airIvValid(b)) { return airIvInvalid(); }
  return vec2f(min(a.x, b.x), max(a.y, b.y));
}

fn airIvOrdered(bits: u32) -> u32 {
  if ((bits & 0x80000000u) != 0u) { return ~bits; }
  return bits ^ 0x80000000u;
}

fn airIvFromOrdered(key: u32) -> f32 {
  if ((key & 0x80000000u) != 0u) { return bitcast<f32>(key ^ 0x80000000u); }
  return bitcast<f32>(~key);
}

fn airIvExpand(a: vec2f, steps: u32) -> vec2f {
  if (!airIvValid(a) || steps > 128u) { return airIvInvalid(); }
  let lo = airIvOrdered(bitcast<u32>(a.x));
  let hi = airIvOrdered(bitcast<u32>(a.y));
  // Ordered finite range: negative max-finite through positive max-finite.
  if (lo < 0x00800000u + steps || hi > 0xff7fffffu - steps) { return airIvInvalid(); }
  return airIvHull(airIvPoint(airIvFromOrdered(lo - steps)), airIvPoint(airIvFromOrdered(hi + steps)));
}

fn airIvComputed(value: f32) -> vec2f {
  if (!airIvFinite(value)) { return airIvInvalid(); }
  if ((bitcast<u32>(value) & 0x7fffffffu) == 0u) {
    let normal = bitcast<f32>(0x00800000u);
    return vec2f(-normal, normal);
  }
  return airIvPoint(value);
}

fn airIvEnclose(lo: f32, hi: f32, steps: u32) -> vec2f {
  if (!airIvFinite(lo) || !airIvFinite(hi) || lo > hi) { return airIvInvalid(); }
  let lower = airIvComputed(lo);
  let upper = airIvComputed(hi);
  return airIvExpand(airIvHull(lower, upper), steps);
}

fn airIvAdd(a: vec2f, b: vec2f) -> vec2f {
  if (!airIvValid(a) || !airIvValid(b)) { return airIvInvalid(); }
  return airIvEnclose(a.x + b.x, a.y + b.y, 4u);
}

fn airIvSub(a: vec2f, b: vec2f) -> vec2f {
  if (!airIvValid(a) || !airIvValid(b)) { return airIvInvalid(); }
  return airIvEnclose(a.x - b.y, a.y - b.x, 4u);
}

fn airIvMul(a: vec2f, b: vec2f) -> vec2f {
  if (!airIvValid(a) || !airIvValid(b)) { return airIvInvalid(); }
  let values = vec4f(a.x * b.x, a.x * b.y, a.y * b.x, a.y * b.y);
  if (!airIvFinite(values.x) || !airIvFinite(values.y) || !airIvFinite(values.z) || !airIvFinite(values.w)) {
    return airIvInvalid();
  }
  return airIvEnclose(min(min(values.x, values.y), min(values.z, values.w)),
    max(max(values.x, values.y), max(values.z, values.w)), 4u);
}

fn airIvDiv(a: vec2f, b: vec2f) -> vec2f {
  if (!airIvValid(a) || !airIvValid(b)) { return airIvInvalid(); }
  if (b.x <= 0.0 && b.y >= 0.0) { return airIvInvalid(); }
  if ((bitcast<u32>(b.x) & 0x7fffffffu) > 0x7e800000u ||
      (bitcast<u32>(b.y) & 0x7fffffffu) > 0x7e800000u) { return airIvInvalid(); }
  let values = vec4f(a.x / b.x, a.x / b.y, a.y / b.x, a.y / b.y);
  if (!airIvFinite(values.x) || !airIvFinite(values.y) || !airIvFinite(values.z) || !airIvFinite(values.w)) {
    return airIvInvalid();
  }
  return airIvEnclose(min(min(values.x, values.y), min(values.z, values.w)),
    max(max(values.x, values.y), max(values.z, values.w)), 128u);
}

fn airIvSqrt(a: vec2f) -> vec2f {
  if (!airIvValid(a)) { return airIvInvalid(); }
  if (!(a.x > 0.0) || (bitcast<u32>(a.y) & 0x7fffffffu) > 0x7e800000u) { return airIvInvalid(); }
  return airIvEnclose(sqrt(a.x), sqrt(a.y), 128u);
}

fn airIvDot3(ax: vec2f, ay: vec2f, az: vec2f, bx: vec2f, by: vec2f, bz: vec2f) -> vec2f {
  let x = airIvMul(ax, bx);
  let y = airIvMul(ay, by);
  let z = airIvMul(az, bz);
  let xy = airIvAdd(airIvAdd(x, y), z);
  let xz = airIvAdd(airIvAdd(x, z), y);
  let yz = airIvAdd(airIvAdd(y, z), x);
  return airIvHull(airIvHull(xy, xz), yz);
}
`;
