
struct Frame { flags1: vec4f, orbitalDetail: vec4f, prevCamRight: vec4f }
struct Hit { t: f32 }
var<private> u: Frame;
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
@group(0) @binding(1) var gbufHit0: texture_storage_2d<rgba32float,read>;
@group(0) @binding(2) var colorInput: texture_2d<f32>;
fn uResolution() -> vec2f { return vec2f(128,80); }
fn uFov() -> f32 { return 60.0; }
fn uFocusDist() -> f32 { return 2.0; }
fn uAperture() -> f32 { return 0.4; }
fn uEyeOffsetX() -> f32 { return 0.0; }
fn uTime() -> f32 { return 0.0; }
fn uDofNoiseResample() -> f32 { return 1.0; }
fn coverageSampleFramebufferOffset(phase: f32) -> vec2f { return vec2f(0.0); }
fn proOutputRadiance(pixel: vec2i) -> vec3f { return textureLoad(colorInput,pixel,0).rgb; }
fn thinLensCocRadius(depth: f32, focusDistance: f32, apertureDiameter: f32, focalPixels: f32, rayCosine: f32) -> f32 {
  if (!(apertureDiameter > 0.0001) || !(focusDistance > 0.0) || !(focalPixels > 0.0) || !(rayCosine > 0.0)) {
    return 0.0;
  }
  let objectDistance = select(1.0e6, depth, depth > 0.0);
  let inverseDelta = abs(1.0 / max(objectDistance, 0.1) - 1.0 / max(focusDistance, 0.1));
  return clamp(0.5 * apertureDiameter * focalPixels * inverseDelta / max(rayCosine, 0.001), 0.0, 32.0);
}
fn proCocPixels(depth: f32, pixel: vec2i) -> f32 {
  let fovScale = max(tan(radians(uFov()) * 0.5), 0.001);
  let uv = proScreenUv(pixel, textureDimensions(gbufHit0));
  // Depth/focus are ray distances, as in proCameraRay's spherical focus model.
  let rayCosine = inverseSqrt(1.0 + dot(uv, uv) * fovScale * fovScale);
  return thinLensCocRadius(depth, uFocusDist(), uAperture(), uResolution().y / fovScale, rayCosine);
}
fn proDepthAt(pixel: vec2i) -> f32 {
  let depth = textureLoad(gbufHit0, pixel).w;
  return select(1.0e6, depth, depth > 0.0);
}
fn proClampPixel(pixel: vec2i, dims: vec2u) -> vec2i {
  // Eye views share a target, but their aperture gathers must stay isolated.
  let beginX = clamp(i32(uEyeOffsetX()), 0, i32(dims.x) - 1);
  let endX = min(beginX + max(i32(uResolution().x), 1) - 1, i32(dims.x) - 1);
  let endY = min(max(i32(uResolution().y), 1) - 1, i32(dims.y) - 1);
  return vec2i(
    clamp(pixel.x, beginX, endX),
    clamp(pixel.y, 0, endY)
  );
}
fn proGatherSample(
  pixel: vec2i,
  offsetPx: vec2f,
  dims: vec2u,
  centerDepth: f32,
  centerCoc: f32
) -> vec4f {
  let sp = proClampPixel(pixel + vec2i(round(offsetPx)), dims);
  let sampleFx = proOutputRadiance(sp);
  let sampleDepth = proDepthAt(sp);
  let sampleCoc = proCocPixels(sampleDepth, sp);
  let maxCoc = max(centerCoc, sampleCoc);
  let depthDiff = abs(sampleDepth - centerDepth);
  let depthW = 1.0 - smoothstep(0.0, max(maxCoc * 0.35, 0.5), depthDiff * 0.5);
  let offsetLen = length(offsetPx);
  let diskW = 1.0 - smoothstep(maxCoc * 0.92, maxCoc + 0.01, offsetLen);
  // Samples outside the aperture have no coverage, even across depth edges.
  let weight = depthW * diskW;
  return vec4f(sampleFx * weight, weight);
}
fn proScreenDofColor(pixel: vec2i, uv: vec2f, lensDisk: vec2f, dims: vec2u, hit: Hit) -> vec3f {
  let fx = proOutputRadiance(pixel);
  if (u.flags1.w < 0.5 || uAperture() <= 0.0001) {
    return fx;
  }

  let centerDepth = select(1.0e6, hit.t, hit.t > 0.0);
  let centerCoc = proCocPixels(centerDepth, pixel);
  if (centerCoc < 0.2) {
    return fx;
  }

  var acc = fx;
  var wsum = 1.0;

  if (u.flags1.w > 2.5) {
    // Smooth must not depend on per-pixel/frame lens jitter: animated surfaces
    // cannot rely on same-pixel temporal history to integrate random samples.
    for (var i = 0; i < 16; i = i + 1) {
      let fi = f32(i);
      let ang = fi * 2.39996323;
      let rad = sqrt((fi + 0.5) / 16.0) * centerCoc;
      let tap = proGatherSample(pixel, vec2f(cos(ang), sin(ang)) * rad, dims, centerDepth, centerCoc);
      acc = acc + tap.xyz;
      wsum = wsum + tap.w;
    }
  } else if (u.flags1.w > 1.5) {
    let tap = proGatherSample(pixel, lensDisk * centerCoc, dims, centerDepth, centerCoc);
    acc = acc + tap.xyz;
    wsum = wsum + tap.w;
  } else {
    for (var s = 0; s < 3; s = s + 1) {
      let fi = f32(s) + 0.5;
      let rr = sqrt(fi / 3.0);
      let aa = fi * 2.39996323;
      let tap = proGatherSample(pixel, vec2f(cos(aa), sin(aa)) * rr * centerCoc, dims, centerDepth, centerCoc);
      acc = acc + tap.xyz;
      wsum = wsum + tap.w;
    }
  }
  return acc / max(wsum, 0.001);
}
fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    // Native strips the canvas Y flip above; this is framebuffer sample dy.
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}
fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453123);
}
fn dofNoiseSeed(uv: vec2f, salt: vec2f) -> vec2f {
  let pixelSeed = uv * uResolution().y;
  let frameIndex = floor(uTime() * 60.0);
  let animated = vec2f(
    hash(vec2f(frameIndex, 13.37)),
    hash(vec2f(frameIndex, 91.71))
  ) * uDofNoiseResample();
  return pixelSeed + salt + animated * vec2f(97.13, 53.71);
}
@compute @workgroup_size(64) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 40960u) { return; }
  let mode = gid.x / 10240u;
  let local = gid.x % 10240u;
  let pixel = vec2i(i32(local % 128u),i32(local / 128u));
  u.flags1.w = f32(mode);
  let dims = textureDimensions(gbufHit0);
  let uv = proScreenUv(pixel,dims);
  let seed = dofNoiseSeed(uv,vec2f(11.7,29.3));
  let radius = sqrt(hash(seed)); let angle = hash(seed+vec2f(43.1,7.9))*6.2831853;
  let lensDisk = radius*vec2f(cos(angle),sin(angle));
  var hit: Hit; hit.t = textureLoad(gbufHit0,pixel).w;
  let color = proScreenDofColor(pixel,uv,lensDisk,dims,hit);
  results[gid.x] = vec4f(color,1.0);
}
