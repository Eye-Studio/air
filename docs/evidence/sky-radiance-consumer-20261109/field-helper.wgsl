
// Upper-hemisphere local sky radiance only; no irradiance/visibility encoding.
// Requires size >= vec2u(1u, 2u), unit directions and an orthonormal frame.
// The duplicated zenith nodes must contain identical radiance.
fn diffuseSkyFieldDirection(texel: vec2u, size: vec2u, east: vec3f, up: vec3f, north: vec3f) -> vec3f {
  let phi = 6.283185307179586 * f32(texel.x) / f32(size.x);
  let v = f32(texel.y) / f32(size.y - 1u);
  let mu = v * v;
  let radial = sqrt(max(0.0, 1.0 - mu * mu));
  return east * (cos(phi) * radial) + north * (sin(phi) * radial) + up * mu;
}

// mu < 0 returns a domain-rejection sentinel, not sky radiance. Callers that
// accept general directions MUST use their exact atmosphere fallback there.
fn diffuseSkyFieldSample(field: texture_2d<f32>, direction: vec3f, east: vec3f, up: vec3f, north: vec3f) -> vec3f {
  let mu = dot(direction, up);
  if (mu < 0.0) { return vec3f(0.0); }
  let size = textureDimensions(field, 0);
  let e = dot(direction, east);
  let n = dot(direction, north);
  var phi = 0.0;
  // Avoid undefined atan2(0, 0) at the pole; choose its canonical x=0 node.
  if (e != 0.0 || n != 0.0) { phi = atan2(n, e); }
  let turns = phi / 6.283185307179586;
  let x = fract(turns) * f32(size.x);
  let y = sqrt(clamp(mu, 0.0, 1.0)) * f32(size.y - 1u);
  let xFloor = floor(x);
  let x0 = u32(xFloor) % size.x;
  let x1 = (x0 + 1u) % size.x;
  let y0 = min(u32(floor(y)), size.y - 1u);
  let y1 = min(y0 + 1u, size.y - 1u);
  let a = textureLoad(field, vec2i(i32(x0), i32(y0)), 0).rgb;
  let b = textureLoad(field, vec2i(i32(x1), i32(y0)), 0).rgb;
  let c = textureLoad(field, vec2i(i32(x0), i32(y1)), 0).rgb;
  let d = textureLoad(field, vec2i(i32(x1), i32(y1)), 0).rgb;
  return mix(mix(a, b, x - xFloor), mix(c, d, x - xFloor), y - f32(y0));
}
