/**
 * Local upper-hemisphere sky RADIANCE, never irradiance or visibility.
 * Contract: size.x >= 1, size.y >= 2; finite unit directions and an orthonormal
 * east/up/north frame. Texels are nodes, not cell centers. All zenith texels
 * describe the same direction and must contain identical radiance.
 * Negative dot(direction, up) is outside the representation: sampling returns
 * zero, NOT a physical sky value. General-direction callers MUST branch to
 * their exact atmosphere fallback for that domain. No runtime activation here.
 */
export function createDiffuseSkyFieldWGSL() {
  return /* wgsl */ `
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
`;
}

const TAU = 2 * Math.PI;
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

/** Independent double-precision node mapping; arguments obey the module contract. */
export function diffuseSkyFieldDirection(texel, size, east, up, north) {
  const phi = TAU * texel[0] / size[0];
  const mu = (texel[1] / (size[1] - 1)) ** 2;
  const radial = Math.sqrt(Math.max(0, 1 - mu * mu));
  return east.map((value, i) => value * Math.cos(phi) * radial
    + north[i] * Math.sin(phi) * radial + up[i] * mu);
}

/** Fractional node coordinates, or null for the explicitly unsupported hemisphere. */
export function diffuseSkyFieldCoordinates(direction, size, east, up, north) {
  const mu = dot(direction, up);
  if (mu < 0) return null;
  const e = dot(direction, east);
  const n = dot(direction, north);
  const turns = (e === 0 && n === 0 ? 0 : Math.atan2(n, e)) / TAU;
  return [(turns - Math.floor(turns)) * size[0],
    Math.sqrt(Math.min(1, Math.max(0, mu))) * (size[1] - 1)];
}

/** Manual bilinear reference. load(x, y) returns RGB; no load on domain rejection. */
export function diffuseSkyFieldSample(size, load, direction, east, up, north) {
  const coordinates = diffuseSkyFieldCoordinates(direction, size, east, up, north);
  if (coordinates === null) return [0, 0, 0];
  const [x, y] = coordinates;
  const xFloor = Math.floor(x);
  const x0 = xFloor % size[0];
  const x1 = (x0 + 1) % size[0];
  const y0 = Math.min(Math.floor(y), size[1] - 1);
  const y1 = Math.min(y0 + 1, size[1] - 1);
  const a = load(x0, y0), b = load(x1, y0);
  const c = load(x0, y1), d = load(x1, y1);
  const tx = x - xFloor, ty = y - y0;
  return a.map((value, i) => (value * (1 - tx) + b[i] * tx) * (1 - ty)
    + (c[i] * (1 - tx) + d[i] * tx) * ty);
}
