// Pure shared mass-preserving isolated-drop geometry. No bindings or solver writes.
// Not a merged surface or a certificate of volume after overlap/glass clipping.
const MASS_CAP_PI: f32 = 3.141592653589793;

fn massCapVolume(radius: f32, height: f32) -> f32 {
  if (height >= radius) { return (4.0 * MASS_CAP_PI / 3.0) * radius * radius * radius; }
  let capHeight = radius + height;
  return (MASS_CAP_PI / 3.0) * capHeight * capHeight * (2.0 * radius - height);
}

// radius, achieved volume, relative volume error, valid(0/1).
fn massCapReconstruct(center: vec3f, floorY: f32, volume: f32) -> vec4f {
  if (!all(abs(center) <= vec3f(4096.0)) || !(abs(floorY) <= 4096.0)
    || !(volume >= 1.0e-18 && volume <= 0.5) || !(center.y >= floorY)) { return vec4f(0.0); }
  let height = center.y - floorY;
  let freeRadius = pow(3.0 * volume / (4.0 * MASS_CAP_PI), 1.0 / 3.0);
  var lo = 0.0;
  var hi = 2.0 * freeRadius;
  // Bracket is derived from the half-sphere volume, not an arbitrary visual bump.
  if (!(hi > 0.0 && hi <= 1.0) || !(massCapVolume(hi, height) >= volume)) { return vec4f(0.0); }
  for (var i = 0u; i < 48u; i++) {
    let mid = lo + (hi - lo) * 0.5;
    if (mid <= lo || mid >= hi) { break; }
    if (massCapVolume(mid, height) < volume) { lo = mid; } else { hi = mid; }
  }
  let radius = lo + (hi - lo) * 0.5;
  let achieved = massCapVolume(radius, height);
  let error = abs(achieved - volume) / volume;
  if (!(radius > 0.0 && radius <= 1.0) || !(error <= 2.0e-5)) { return vec4f(0.0); }
  return vec4f(radius, achieved, error, 1.0);
}

fn massCapSample(center: vec3f, floorY: f32, radius: f32, point: vec3f) -> f32 {
  return min(radius - length(point - center), point.y - floorY);
}
