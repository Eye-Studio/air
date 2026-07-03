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
  blurStrength: f32,
  pathDenoise: f32,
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
  let centerDepth = centerFocus.g;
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
      let sampleDepth = sampleFocus.g;
      let depthWeight = 1.0 - smoothstep(0.08, 0.28, abs(sampleDepth - centerDepth));
      let cocWeight = 1.0 - smoothstep(1.0, 6.0, abs(sampleCoc - centerCoc));
      let spatialWeight = 1.0 - smoothstep(0.0, denoiseRadius + 1.0, length(disk));
      let sampleWeight = max(depthWeight * cocWeight * spatialWeight, 0.0);
      filtered = filtered + loadClamped(sampleP).rgb * sampleWeight;
      weight = weight + sampleWeight;
    }
    color = mix(color, filtered / max(weight, 0.001), 0.22);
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
  if (post.blurStrength > 0.001) {
    let centered = (vec2f(p) + vec2f(0.5) - post.size * 0.5) / max(post.size.y, 1.0);
    let radial = centered * post.radialMotion;
    let motion = clamp(post.motion + radial, vec2f(-72.0), vec2f(72.0)) * clamp(post.blurStrength, 0.0, 1.0);
    let mLen = length(motion);
    if (mLen > 0.15) {
      var trail = color * 1.25;
      trail = trail + loadClamped(p - vec2i(round(motion * 0.25))).rgb;
      trail = trail + loadClamped(p - vec2i(round(motion * 0.50))).rgb;
      trail = trail + loadClamped(p - vec2i(round(motion * 0.75))).rgb;
      trail = trail + loadClamped(p - vec2i(round(motion))).rgb;
      color = mix(color, trail / 5.25, clamp(post.blurStrength * 0.72, 0.0, 0.68));
    }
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
