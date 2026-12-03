fn globalReliefTraceSample(pos: vec3f, rd: vec3f, _tangentSpeed: f32) -> vec4f {
  let dir = globalReliefDirection(pos);
  let ll = globalReliefLatLon(dir);
  let altitude = globalReliefRadialAltitude(pos);
  let field = altitude - globalReliefCoarseHeight(ll.x, ll.y);
  let fallback = vec4f(field, globalRelief[6], 1e30, 0.0);
  if (field <= 0.0 || field > 128.0 || abs(dot(rd, dir)) > 0.04) {
    return fallback;
  }
  let reach = 512.0;
  let radiusMin = uGravityBodyRadius() + altitude - reach;
  let speed = length(rd);
  if (radiusMin <= reach || speed <= 1e-12) { return fallback; }
  // Integrate a bound on angular speed over a segment of length <= reach.
  let angle = reach / radiusMin + 1e-6;
  let cosMin = cos(abs(radians(ll.x)) + angle);
  if (cosMin < 0.01) { return fallback; }
  let gridSize = vec2f(globalRelief[2], globalRelief[3]);
  let gridScale = gridSize / vec2f(6.283185307, 3.141592654);
  let cell = vec2f((ll.y + 180.0) / 360.0, (90.0 - ll.x) / 180.0) * gridSize - vec2f(0.5);
  let origin = floor(cell);
  let span = angle * gridScale / vec2f(cosMin, 1.0) + vec2f(0.001);
  if (origin.y < 0.0 || origin.y >= gridSize.y - 1.0 ||
      any(cell - span <= origin) || any(cell + span >= origin + vec2f(1.0))) {
    return fallback;
  }
  let i = vec2i(origin);
  let size = vec2i(gridSize);
  let a = globalReliefTexel(i.x, i.y, size.x, size.y);
  let b = globalReliefTexel(i.x + 1, i.y, size.x, size.y);
  let c = globalReliefTexel(i.x, i.y + 1, size.x, size.y);
  let d = globalReliefTexel(i.x + 1, i.y + 1, size.x, size.y);
  let slope = vec2f(max(abs(b - a), abs(d - c)), max(abs(c - a), abs(d - b)));
  let heightRate = dot(slope, gridScale / vec2f(cosMin, 1.0)) / radiusMin;
  let radialRate = abs(dot(rd / speed, dir)) + angle;
  return vec4f(field, (radialRate + heightRate) * 1.001 + 0.0001, reach, 1.0);
}
