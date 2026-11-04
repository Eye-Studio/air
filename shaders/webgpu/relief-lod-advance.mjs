/** No bindings, hits or misses. This consumes caller-owned error/domain contracts. */
export function createReliefLodAdvanceWGSL(prefix = 'reliefLod') {
  if (typeof prefix !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix)) throw TypeError('WGSL identifier');
  return `
fn ${prefix}AdvanceFinite(v: f32) -> bool {
  return (bitcast<u32>(v) & 0x7fffffffu) < 0x7f800000u;
}
// (distance, status): 0 invalid, 1 uncertain, 2 positive progress; NEVER hit/miss.
fn ${prefix}Advance(radial: vec2f, height: f32, error: f32,
  lipschitz: f32, speed: f32, maximum: f32, domain: f32) -> vec2f {
  if (!${prefix}AdvanceFinite(radial.x) || !${prefix}AdvanceFinite(radial.y)
    || !${prefix}AdvanceFinite(height) || !${prefix}AdvanceFinite(error)
    || !${prefix}AdvanceFinite(lipschitz) || !${prefix}AdvanceFinite(speed)
    || !${prefix}AdvanceFinite(maximum) || !${prefix}AdvanceFinite(domain)) { return vec2f(0.0); }
  if (any(abs(radial) > vec2f(1152921504606846976.0)) || abs(height) > 1152921504606846976.0 || radial.x > radial.y
    || error < 0.0 || error > 1152921504606846976.0 || lipschitz < 1.0 || lipschitz > 1e6
    || speed < 0.00000095367431640625 || speed > 1e6 || maximum < 0.0 || maximum > 1152921504606846976.0
    || domain < 0.0 || domain > 1152921504606846976.0) { return vec2f(0.0); }
  let guard = 0.000003814697265625 * (abs(radial.x) + abs(radial.y) + abs(height) + error + 1.0);
  let lower = radial.x - height - error - guard;
  if (!(lower > 0.0)) { return vec2f(0.0, 1.0); }
  let step = lower / (lipschitz * speed) * 0.99999237060546875;
  let distance = min(step, min(maximum, domain));
  if (!${prefix}AdvanceFinite(distance) || !(distance >= 1.1754943508222875e-38)) { return vec2f(0.0, 1.0); }
  return vec2f(distance, 2.0);
}
`;
}
