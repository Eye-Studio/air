(function () {
  function createPostWGSL(sceneFormat) {
    return `
struct PostUniforms {
  size: vec2f,
  mode: f32,
  sharpness: f32,
  fgMode: f32,
  skipScene: f32,
  motion: vec2f,
  frameAlpha: f32,
  resetAccum: f32,
  dofMode: f32,
  radialMotion: f32,
  motionBlurStrength: f32,
  pathDenoise: f32,
  fov: f32,
  _pad0: f32,
  camPos: vec3f,
  _pad1: f32,
  camForward: vec3f,
  _pad2: f32,
  camRight: vec3f,
  _pad3: f32,
  camUp: vec3f,
  _pad4: f32,
  prevCamPos: vec3f,
  _pad5: f32,
  prevForward: vec3f,
  _pad6: f32,
  prevRight: vec3f,
  _pad7: f32,
  prevUp: vec3f,
  _pad8: f32,
};

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var outputTex: texture_storage_2d<${sceneFormat}, write>;
@group(0) @binding(2) var<uniform> post: PostUniforms;
@group(0) @binding(3) var previousTex: texture_2d<f32>;
@group(0) @binding(4) var accumTex: texture_2d<f32>;
@group(0) @binding(5) var focusTex: texture_2d<f32>;

fn loadClamped(p: vec2i) -> vec4f {
  let maxP = vec2i(i32(post.size.x) - 1, i32(post.size.y) - 1);
  return textureLoad(sourceTex, clamp(p, vec2i(0), maxP), 0);
}

fn loadPreviousClamped(p: vec2i) -> vec4f {
  let maxP = vec2i(i32(post.size.x) - 1, i32(post.size.y) - 1);
  return textureLoad(previousTex, clamp(p, vec2i(0), maxP), 0);
}

fn loadAccumClamped(p: vec2i) -> vec4f {
  let maxP = vec2i(i32(post.size.x) - 1, i32(post.size.y) - 1);
  return textureLoad(accumTex, clamp(p, vec2i(0), maxP), 0);
}

fn loadFocusClamped(p: vec2i) -> vec4f {
  let maxP = vec2i(i32(post.size.x) - 1, i32(post.size.y) - 1);
  return textureLoad(focusTex, clamp(p, vec2i(0), maxP), 0);
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.299, 0.587, 0.114));
}

fn decodeDepth(logDepth: f32) -> f32 {
  return max(exp2(logDepth) - 1.0, 0.0);
}

fn fovScale() -> f32 {
  return tan(radians(post.fov) * 0.5);
}

fn pixelToRay(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f) -> vec3f {
  let screen = (uv - vec2f(0.5)) * 2.0;
  return normalize(forward + screen.x * fovScale() * right + screen.y * fovScale() * up);
}

fn projectToUv(world: vec3f, camPos: vec3f, forward: vec3f, right: vec3f, up: vec3f) -> vec2f {
  let rel = world - camPos;
  let vz = dot(rel, forward);
  if (vz <= 0.01) {
    return vec2f(-10.0);
  }
  let scale = fovScale();
  let vx = dot(rel, right);
  let vy = dot(rel, up);
  return vec2f(vx / (vz * scale), vy / (vz * scale)) * 0.5 + vec2f(0.5);
}

fn velocityMotionBlur(color: vec3f, p: vec2i, depth: f32) -> vec3f {
  let strength = clamp(post.motionBlurStrength, 0.0, 1.0);
  if (strength < 0.001 || depth <= 0.0) {
    return color;
  }
  let uv = (vec2f(p) + vec2f(0.5)) / post.size;
  let world = post.camPos + pixelToRay(uv, post.camForward, post.camRight, post.camUp) * depth;
  let prevUv = projectToUv(world, post.prevCamPos, post.prevForward, post.prevRight, post.prevUp);
  if (prevUv.x < -5.0) {
    return color;
  }
  var velPx = (uv - prevUv) * post.size;
  let screenFromCenter = uv - vec2f(0.5);
  let fallbackVel = post.motion + screenFromCenter * post.radialMotion;
  if (length(fallbackVel) > length(velPx)) {
    velPx = mix(velPx, fallbackVel, 0.65);
  }
  velPx = velPx * (0.25 + strength * 1.75);
  let len = length(velPx);
  if (len < 0.35) {
    return color;
  }
  let maxLen = mix(18.0, 54.0, strength);
  if (len > maxLen) {
    velPx = velPx * (maxLen / len);
  }
  const SAMPLE_COUNT = 14;
  var sum = color;
  var wsum = 1.0;
  for (var i = 1; i <= SAMPLE_COUNT; i = i + 1) {
    let t = f32(i) / f32(SAMPLE_COUNT);
    let off = round(velPx * t);
    let sampleP = p - vec2i(off);
    let sampleColor = loadClamped(sampleP).rgb;
    let sampleDepth = decodeDepth(loadFocusClamped(sampleP).g);
    let depthOk = 1.0 - smoothstep(0.12, 0.42, abs(sampleDepth - depth) / max(depth, 0.1));
    let w = (1.0 - t * 0.3) * depthOk;
    sum = sum + sampleColor * w;
    wsum = wsum + w;
  }
  return sum / max(wsum, 0.001);
}

fn pathDenoiseColor(p: vec2i, centerColor: vec3f, centerFocus: vec4f) -> vec3f {
  let centerDepth = centerFocus.g;
  let centerCoc = centerFocus.r;
  var sum = centerColor * 2.5;
  var weight = 2.5;
  for (var oy = -1; oy <= 1; oy = oy + 1) {
    for (var ox = -1; ox <= 1; ox = ox + 1) {
      if (ox == 0 && oy == 0) {
        continue;
      }
      let sp = p + vec2i(ox, oy);
      let sampleColor = loadClamped(sp).rgb;
      let sampleFocus = loadFocusClamped(sp);
      let dxy = vec2f(f32(ox), f32(oy));
      let spatialWeight = exp(-dot(dxy, dxy) * 0.38);
      let depthWeight = exp(-abs(sampleFocus.g - centerDepth) * 18.0);
      let cocWeight = exp(-abs(sampleFocus.r - centerCoc) * 0.18);
      let colorWeight = exp(-abs(luma(sampleColor) - luma(centerColor)) * 5.5);
      let w = spatialWeight * depthWeight * cocWeight * colorWeight;
      sum = sum + sampleColor * w;
      weight = weight + w;
    }
  }
  return sum / max(weight, 0.001);
}

@compute @workgroup_size(8, 8)
fn postMain(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= i32(post.size.x) || p.y >= i32(post.size.y)) {
    return;
  }

  let center = loadClamped(p);
  if (post.skipScene > 0.5) {
    var prevP = p;
    if (post.fgMode > 1.5) {
      prevP = p - vec2i(round(post.motion));
    }
    let generated = vec4f(loadPreviousClamped(prevP).rgb, 1.0);
    let history = loadAccumClamped(p);
    let alpha = clamp(post.frameAlpha, 0.0, 1.0);
    var outColor = generated;
    if (post.resetAccum < 0.5 && alpha < 0.999) {
      outColor = vec4f(mix(history.rgb, generated.rgb, alpha), 1.0);
    }
    textureStore(outputTex, p, outColor);
    return;
  }

  var color = center.rgb;
  let centerFocus = loadFocusClamped(p);
  let centerCoc = clamp(centerFocus.r, 0.0, 32.0);
  let centerDepth = decodeDepth(centerFocus.g);
  let centerLogDepth = centerFocus.g;
  if (post.pathDenoise > 0.5) {
    let denoised = pathDenoiseColor(p, color, centerFocus);
    color = mix(color, denoised, 0.72);
  }
  if (post.dofMode > 2.5 && centerCoc > 0.1) {
    let denoiseRadius = clamp(centerCoc * 0.08 + 0.75, 0.75, 2.25);
    var filtered = center.rgb;
    var weight = 1.0;
    for (var i = 0; i < 16; i = i + 1) {
      let fi = f32(i) + 0.5;
      let r = sqrt(fi / 16.0);
      let a = fi * 2.39996323;
      let disk = vec2f(cos(a), sin(a)) * r * denoiseRadius;
      let sampleP = p + vec2i(round(disk));
      let sampleFocus = loadFocusClamped(sampleP);
      let sampleCoc = clamp(sampleFocus.r, 0.0, 32.0);
      let sampleLogDepth = sampleFocus.g;
      let depthWeight = 1.0 - smoothstep(0.08, 0.28, abs(sampleLogDepth - centerLogDepth));
      let cocWeight = 1.0 - smoothstep(1.0, 6.0, abs(sampleCoc - centerCoc));
      let spatialWeight = 1.0 - smoothstep(0.0, denoiseRadius + 1.0, length(disk));
      let sampleWeight = max(depthWeight * cocWeight * spatialWeight, 0.0);
      filtered = filtered + loadClamped(sampleP).rgb * sampleWeight;
      weight = weight + sampleWeight;
    }
    color = mix(color, filtered / max(weight, 0.001), 0.22);
  }
  if (post.motionBlurStrength > 0.001) {
    color = velocityMotionBlur(color, p, centerDepth);
  }
  let alpha = clamp(post.frameAlpha, 0.0, 1.0);
  if (post.mode > 0.5 && post.sharpness > 0.001) {
    let left = loadClamped(p + vec2i(-1, 0)).rgb;
    let right = loadClamped(p + vec2i(1, 0)).rgb;
    let up = loadClamped(p + vec2i(0, -1)).rgb;
    let down = loadClamped(p + vec2i(0, 1)).rgb;
    let blur = (left + right + up + down) * 0.25;
    color = clamp(color + (color - blur) * post.sharpness * 1.35, vec3f(0.0), vec3f(1.0));
  }
  let current = vec4f(color, 1.0);
  let history = loadAccumClamped(p);
  var outColor = current;
  if (post.resetAccum < 0.5 && alpha < 0.999) {
    outColor = vec4f(mix(history.rgb, current.rgb, alpha), 1.0);
  }
  textureStore(outputTex, p, outColor);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuPost = { createPostWGSL };
})();
