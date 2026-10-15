fn orbitalIntervalHit(o: vec3f, d: vec3f, start: f32, end: f32) -> f32 {
  if (start > end) { return -1.0; }
  let r = orbitalRingTubeRadius();
  let iterations = i32(clamp(u.orbitalDetail.y, 1.0, 24.0));
  var lo = start;
  var hi = end;
  let atStart = length(orbitalProfile(fma(d, vec3f(start), o))) - r;
  if (abs(atStart) < 0.001) { return start; }
  if (atStart > 0.0) {
    // Find the closest point in this bounded annulus interval, then bracket entry.
    for (var i = 0; i < iterations; i++) {
      let mid = (lo + hi) * 0.5;
      let p = fma(d, vec3f(mid), o);
      let cross = orbitalProfile(p);
      let rho = length(vec2f(orbitalRingMajorRadius() + p.x, p.z));
      let slope = cross.x * dot(vec2f(orbitalRingMajorRadius() + p.x, p.z), d.xz) / max(rho, 1.0) + p.y * d.y;
      if (slope < 0.0) { lo = mid; } else { hi = mid; }
    }
    hi = (lo + hi) * 0.5;
    if (length(orbitalProfile(fma(d, vec3f(hi), o))) > r + 0.001) { return -1.0; }
    lo = start;
  }
  for (var i = 0; i < iterations; i++) {
    let mid = (lo + hi) * 0.5;
    let outside = length(orbitalProfile(fma(d, vec3f(mid), o))) > r;
    if (outside == (atStart > 0.0)) { lo = mid; } else { hi = mid; }
    if (hi - lo < max(0.001, mid * 1e-7)) { break; }
  }
  return (lo + hi) * 0.5;
}
