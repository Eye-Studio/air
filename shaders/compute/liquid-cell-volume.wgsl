// Conservative positive volume of a trilinear unit cube. Fixed solid masks
// are a separate constraint; do not multiply independently measured fractions.
const LTC_TETRA: array<vec4u, 6> = array<vec4u, 6>(
  vec4u(0, 1, 3, 7), vec4u(0, 1, 5, 7), vec4u(0, 2, 3, 7),
  vec4u(0, 2, 6, 7), vec4u(0, 4, 5, 7), vec4u(0, 4, 6, 7));
const LTC_MIXED: array<vec4u, 6> = array<vec4u, 6>(
  vec4u(0, 1, 2, 3), vec4u(4, 5, 6, 7), vec4u(0, 1, 4, 5),
  vec4u(2, 3, 6, 7), vec4u(0, 2, 4, 6), vec4u(1, 3, 5, 7));

fn ltcLerp(a: f32, b: f32, t: f32, up: bool) -> f32 {
  return lvbAdd(lvbMul(a, 1.0 - t, up), lvbMul(b, t, up), up);
}

fn ltcSample(c0: vec4f, c1: vec4f, uvw: vec3f, up: bool) -> f32 {
  let xy0 = ltcLerp(ltcLerp(c0.x, c0.y, uvw.x, up),
    ltcLerp(c0.z, c0.w, uvw.x, up), uvw.y, up);
  let xy1 = ltcLerp(ltcLerp(c1.x, c1.y, uvw.x, up),
    ltcLerp(c1.z, c1.w, uvw.x, up), uvw.y, up);
  return ltcLerp(xy0, xy1, uvw.z, up);
}

// Monotone outward perturbation, not zero snapping: tiny positive values move
// down to zero or up to the minimum supported magnitude; negatives vice versa.
fn ltcAffineFraction(raw: vec4f, up: bool) -> f32 {
  var maximum = 0.0;
  for (var i = 0u; i < 4u; i++) {
    if (!lvbIsNormalOrZero(raw[i])) { lvbMarkBad(); return 0.0; }
    maximum = max(maximum, abs(raw[i]));
  }
  if (maximum == 0.0) { return 0.0; }
  let exponent = frexp(maximum).exp;
  var values = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    var value = ldexp(raw[i], -exponent);
    if (raw[i] != 0.0 && abs(value) < 0.00000095367431640625) {
      if (raw[i] > 0.0) { value = select(0.0, 0.00000095367431640625, up); }
      else { value = select(-0.00000095367431640625, 0.0, up); }
    }
    values[i] = value;
  }
  return ltvPositiveFraction(values, up);
}

fn ltcPacked(c0: vec4f, c1: vec4f, index: u32) -> f32 {
  return select(c0[index & 3u], c1[index & 3u], index >= 4u);
}

fn ltcFraction(low0: vec4f, low1: vec4f, high0: vec4f, high1: vec4f) -> vec2f {
  var minimum = low0.x;
  var maximum = high0.x;
  for (var i = 0u; i < 8u; i++) {
    let lo = ltcPacked(low0, low1, i); let hi = ltcPacked(high0, high1, i);
    if (!lvbIsNormalOrZero(lo) || !lvbIsNormalOrZero(hi) || lo > hi) {
      lvbMarkBad(); return vec2f(0.0);
    }
    minimum = min(minimum, lo); maximum = max(maximum, hi);
  }
  if (minimum > 0.0) { return vec2f(1.0); }
  if (maximum <= 0.0) { return vec2f(0.0); }
  var curvature = 0.0;
  for (var pair = 0u; pair < 3u; pair++) {
    var bound = 0.0;
    for (var endpoint = 0u; endpoint < 2u; endpoint++) {
      let ids = LTC_MIXED[pair * 2u + endpoint];
      let lo = lvbAdd(lvbAdd(lvbAdd(ltcPacked(low0, low1, ids.x), -ltcPacked(high0, high1, ids.y), false),
        -ltcPacked(high0, high1, ids.z), false), ltcPacked(low0, low1, ids.w), false);
      let hi = lvbAdd(lvbAdd(lvbAdd(ltcPacked(high0, high1, ids.x), -ltcPacked(low0, low1, ids.y), true),
        -ltcPacked(low0, low1, ids.z), true), ltcPacked(high0, high1, ids.w), true);
      bound = max(bound, max(abs(lo), abs(hi)));
    }
    curvature = lvbAdd(curvature, bound, true);
  }
  let error = lvbMul(curvature, 0.25, true);
  var lower = 0.0;
  var upper = 0.0;
  for (var tetra = 0u; tetra < 6u; tetra++) {
    let ids = LTC_TETRA[tetra];
    var lo = vec4f(0.0); var hi = vec4f(0.0);
    for (var vertex = 0u; vertex < 4u; vertex++) {
      lo[vertex] = lvbAdd(ltcPacked(low0, low1, ids[vertex]), -error, false);
      hi[vertex] = lvbAdd(ltcPacked(high0, high1, ids[vertex]), error, true);
    }
    lower = lvbAdd(lower, ltcAffineFraction(lo, false), false);
    upper = lvbAdd(upper, ltcAffineFraction(hi, true), true);
  }
  return vec2f(clamp(ltvQuotient(lower, 6.0, false), 0.0, 1.0),
    clamp(ltvQuotient(upper, 6.0, true), 0.0, 1.0));
}
