
struct Frame { prevCamUp: vec4f }
struct Hit { t: f32, emission: f32, reflectivity: f32, color: vec3f, normal: vec3f }
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
var<private> u: Frame;
var<private> time: f32;
var<private> rays: u32;
fn uTime() -> f32 { return time; }
fn uResolution() -> vec2f { return vec2f(64); }
fn diskBasis(n: vec3f) -> mat3x3f { return mat3x3f(vec3f(1,0,0), vec3f(0,1,0), vec3f(0,0,1)); }
fn traceScene(ro: vec3f, rd: vec3f) -> Hit { rays = rays + 1u; var h: Hit; h.t = -1.0; return h; }
fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit) -> vec3f { return rd * 0.5 + vec3f(0.5); }
fn pathMixBits(value: u32) -> u32 {
  var x = value;
  x = (x ^ (x >> 16u)) * 0x7feb352du;
  x = (x ^ (x >> 15u)) * 0x846ca68bu;
  return x ^ (x >> 16u);
}
fn pathCosineSample(pixel: vec2i, tick: u32, index: u32) -> vec3f {
  let seed = pathMixBits(bitcast<u32>(pixel.x))
    ^ pathMixBits(bitcast<u32>(pixel.y) + 0x9e3779b9u)
    ^ pathMixBits(tick + 0x85ebca6bu) ^ pathMixBits(index + 0xc2b2ae35u);
  let xi = vec2f(f32(pathMixBits(seed) >> 8u),
                 f32(pathMixBits(seed ^ 0x68bc21ebu) >> 8u)) / 16777216.0;
  // Four equal-area disk strata, lifted to the full cosine hemisphere.
  // No always-normal ray: it creates coherent projected objects on receivers.
  let r2 = (f32(index) + xi.x) * 0.25;
  let phi = xi.y * 6.28318530718;
  return vec3f(sqrt(r2) * cos(phi), sqrt(r2) * sin(phi), sqrt(1.0 - r2));
}
fn pathIndirect(ro: vec3f, rd: vec3f, hit: Hit, uv: vec2f) -> vec3f {
  if (hit.emission > 0.001 || hit.t > 80.0) {
    return vec3f(0.0);
  }
  let pos = ro + rd * hit.t;
  let n = hit.normal;
  let diffuseSurface = hit.color * clamp(1.0 - hit.reflectivity * 0.82, 0.12, 1.0);
  let basis = diskBasis(n);
  let pixel = vec2i(floor(uv * uResolution().y));
  var tick = u32(max(floor(uTime() * 60.0), 0.0));
  // Zero preserves external fixture/older-host time sampling. Real hosts send
  // one exactly represented serial per real frame, shared by all its views.
  if (u.prevCamUp.w >= 1.0) { tick = u32(u.prevCamUp.w) - 1u; }
  var indirect = vec3f(0.0);

  for (var i = 0; i < 4; i = i + 1) {
    let sampleDir = basis * pathCosineSample(pixel, tick, u32(i));
    let sampleRo = pos + n * 0.045 + sampleDir * 0.015;
    let h = traceScene(sampleRo, sampleDir);
    // Lambertian cos(theta)/pi cancels the cosine sampling PDF. Radiance
    // along the secondary ray does not have an extra distance attenuation.
    indirect = indirect + secondaryBounceRadiance(sampleRo, sampleDir, h);
  }

  // Misses already integrate visible sky. Adding the fixed-direction ambient
  // estimate again both double-counts it and stamps hard window-shaped patches.
  return diffuseSurface * indirect * 0.25;
}
@compute @workgroup_size(64) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 10u) { return; }
  let cases = array<vec2f, 10>(vec2f(0.0, 1.0), vec2f(0.0, 2.0), vec2f(0.0, 3.0), vec2f(0.0, 4.0), vec2f(1000.0, 2.0), vec2f(0.0, 16777215.0), vec2f(0.0, 0.0), vec2f(0.5, 0.0), vec2f(0.0, 31.0), vec2f(0.0, 2.0));
  time = cases[gid.x].x; u.prevCamUp = vec4f(0, 0, 0, cases[gid.x].y); rays = 0u;
  var h: Hit; h.t = 1.0; h.color = vec3f(1); h.normal = vec3f(0,0,1);
  results[gid.x * 2u] = vec4f(pathIndirect(vec3f(0), vec3f(0,0,1), h, vec2f(0.5)), 1);
  results[gid.x * 2u + 1u] = vec4f(f32(rays), 0, 0, 1);
}
