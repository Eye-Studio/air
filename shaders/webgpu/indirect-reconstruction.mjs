/** Opt-in spatial GI candidate. No host activation, quality or performance claim.
 * Owner must snapshot 512B per view, order sparse/base producers before this
 * consumer, bind six same-sized textures, and keep sparse/base/dest distinct.
 * Primary rays must be pixel-centered (no aperture or coverage jitter).
 */
export function createIndirectReconstructionWGSL() {
  return /* wgsl */ `
struct ReconstructionFrame { frame: array<vec4f, 32>, }
@group(0) @binding(0) var<uniform> u: ReconstructionFrame;
@group(1) @binding(0) var hit0: texture_storage_2d<rgba32float, read>;
@group(1) @binding(1) var hit1: texture_storage_2d<rgba16float, read>;
@group(1) @binding(2) var hit2: texture_storage_2d<rgba16float, read>;
@group(1) @binding(3) var sparseGI: texture_storage_2d<rgba16float, read>;
@group(1) @binding(4) var base: texture_storage_2d<rgba16float, read>;
@group(1) @binding(5) var dest: texture_storage_2d<rgba16float, write>;
@group(1) @binding(6) var<storage, read_write> coverage: array<u32>;

fn finite1(v: f32) -> bool { return abs(v) <= 3.402823466e38; }
fn finite3(v: vec3f) -> bool { return all(abs(v) <= vec3f(3.402823466e38)); }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(3.402823466e38)); }
fn rectPixel(p: vec2i) -> bool {
  return all(p >= vec2i(0)) && all(vec2u(p) < textureDimensions(hit0))
    && all(vec2u(p) < textureDimensions(hit1)) && all(vec2u(p) < textureDimensions(hit2))
    && all(vec2u(p) < textureDimensions(sparseGI)) && all(vec2u(p) < textureDimensions(base))
    && all(vec2u(p) < textureDimensions(dest));
}
struct Surface {
  normal: vec3f, t: f32, diffuse: vec3f, flags: u32,
  sphereId: f32, valid: bool, bypass: bool,
}
fn surface(p: vec2i) -> Surface {
  let a = textureLoad(hit0, p); let b = textureLoad(hit1, p); let c = textureLoad(hit2, p);
  var s: Surface;
  if (!finite4(a) || !finite4(b) || !finite4(c) || c.z < 0.0 || c.z > 127.0
      || abs(c.z - round(c.z)) > 0.01) { return s; }
  s.flags = u32(c.z + 0.01); s.t = a.w; s.sphereId = c.w;
  let rigid = (s.flags & 64u) != 0u;
  let emission = select(c.y, 0.0, (s.flags & 66u) != 0u);
  s.bypass = a.w < 0.0 || a.w >= 80.0 || (s.flags & 12u) != 0u || emission > 0.001;
  if (s.bypass) { s.valid = true; return s; }
  let n2 = dot(a.xyz, a.xyz);
  if (!finite1(n2) || n2 <= 1e-12) { return s; }
  s.normal = a.xyz * inverseSqrt(n2);
  s.diffuse = select(b.xyz, vec3f(1.0), rigid)
    * clamp(1.0 - select(b.w, 0.04, rigid) * 0.82, 0.12, 1.0);
  s.sphereId = select(c.w, -1.0, rigid);
  s.valid = finite3(s.diffuse) && all(s.diffuse >= vec3f(0.0));
  return s;
}
fn cameraRay(p: vec2i) -> vec3f {
  var uv = (vec2f(p) + vec2f(0.5) - vec2f(u.frame[0].z, 0.0)
    - 0.5 * u.frame[0].xy) / u.frame[0].y;
  uv.y *= u.frame[29].w;
  let scale = tan(radians(u.frame[1].w) * 0.5);
  let v = u.frame[18].xyz + uv.x * scale * u.frame[19].xyz + uv.y * scale * u.frame[20].xyz;
  let n2 = dot(v, v);
  if (!finite3(v) || !finite1(n2) || n2 <= 1e-12) { return vec3f(0.0); }
  return v * inverseSqrt(n2);
}
fn compatible(t: Surface, s: Surface, tp: vec3f, sp: vec3f) -> bool {
  if (!s.valid || s.bypass || s.flags != t.flags || dot(t.normal, s.normal) < 0.95
    || ((t.flags & 67u) == 0u && t.sphereId != s.sphereId)
    || !finite3(tp) || !finite3(sp)) { return false; }
  // cam + rd*t differences cancel the common camera origin exactly here.
  let d = sp - tp;
  let tolerance = max(0.01, 0.002 * min(t.t, s.t));
  return abs(dot(d, t.normal)) <= tolerance && abs(dot(d, s.normal)) <= tolerance;
}
fn validGI(gi: vec3f) -> bool { return finite3(gi) && all(gi >= vec3f(0.0)); }

@compute @workgroup_size(8, 8)
fn indirectReconstructMain(@builtin(global_invocation_id) gid: vec3u) {
  let view = u.frame[0].xyz;
  if (!finite3(view) || any(view != floor(view)) || any(view.xy <= vec2f(0.0))
      || any(view > vec3f(2147483000.0)) || view.z < 0.0) { return; }
  let size = vec2u(view.xy);
  if (gid.x >= size.x || gid.y >= size.y) { return; }
  let p = vec2i(gid.xy) + vec2i(i32(view.z), 0);
  if (!rectPixel(p)) { return; }
  let index = gid.y * size.x + gid.x;
  if (index >= arrayLength(&coverage)) { return; }
  let original = textureLoad(base, p);
  textureStore(dest, p, original); coverage[index] = 0u;
  let receiver = surface(p);
  if (!receiver.valid) { return; }
  if (receiver.bypass) { coverage[index] = 3u; return; }
  if ((gid.x & 1u) == 0u && (gid.y & 1u) == 0u) {
    let gi = textureLoad(sparseGI, p).rgb;
    let rgb = original.rgb + gi;
    if (validGI(gi) && finite3(rgb) && all(abs(rgb) <= vec3f(65504.0))) {
      textureStore(dest, p, vec4f(rgb, original.a)); coverage[index] = 1u;
    }
    return;
  }
  if (abs(u.frame[29].w) != 1.0) { return; }
  let ray = cameraRay(p);
  if (dot(ray, ray) < 0.5) { return; }
  let tp = ray * receiver.t;
  var sum = vec3f(0.0); var weights = vec3f(0.0); var supported = false;
  let center = vec2i(gid.xy / 2u);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let local = (center + vec2i(x, y)) * 2;
      if (any(local < vec2i(0)) || any(vec2u(local) >= size)) { continue; }
      let q = local + vec2i(i32(view.z), 0);
      if (!rectPixel(q)) { continue; }
      let source = surface(q); let sr = cameraRay(q);
      if (dot(sr, sr) < 0.5 || !compatible(receiver, source, tp, sr * source.t)) { continue; }
      // Never load sparse values outside the view-local even/even subset.
      let gi = textureLoad(sparseGI, q).rgb;
      if (!validGI(gi)) { continue; }
      supported = true;
      let delta = vec2f(local) - vec2f(gid.xy);
      let weight = 1.0 / (1.0 + dot(delta, delta));
      for (var c = 0u; c < 3u; c++) {
        if (source.diffuse[c] > 0.0) {
          let incoming = gi[c] / source.diffuse[c];
          if (finite1(incoming)) { sum[c] += incoming * weight; weights[c] += weight; }
        }
      }
    }
  }
  if (!supported) { return; }
  var gi = vec3f(0.0);
  for (var c = 0u; c < 3u; c++) {
    if (receiver.diffuse[c] > 0.0 && weights[c] == 0.0) { return; }
    if (weights[c] > 0.0) { gi[c] = sum[c] / weights[c] * receiver.diffuse[c]; }
  }
  let rgb = original.rgb + gi;
  if (!finite3(rgb) || any(abs(rgb) > vec3f(65504.0))) { return; }
  textureStore(dest, p, vec4f(rgb, original.a)); coverage[index] = 2u;
}
`;
}
