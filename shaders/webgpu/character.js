(function () {
  function coverageSamplePatternWGSL() {
    const shared = window.EngineShaderChunks && window.EngineShaderChunks.webgpuRay
      && window.EngineShaderChunks.webgpuRay.createCoverageSamplePatternWGSL;
    if (typeof shared !== 'function') throw new Error('ray-header.js must load before character.js');
    return shared();
  }

  const VS_WGSL = `
struct Uniforms {
  viewProj: mat4x4f,
  model: mat4x4f,
  sunDir: vec4f,
  lighting: vec4f,
  localLightPos0: vec4f,
  localLightColor0: vec4f,
  localLightPos1: vec4f,
  localLightColor1: vec4f,
  localLightPos2: vec4f,
  localLightColor2: vec4f,
  shadowPlanePoint: vec4f,
  shadowPlaneNormal: vec4f,
  shadowDirOpacity: vec4f,
  displayParams: vec4f,
  prevViewProj: mat4x4f,
  prevModel: mat4x4f,
  // xy = resolution px, z = motion correspondence valid, w = focusDist
  motionParams: vec4f,
  // x = coverage sample; yz = eye viewport origin in framebuffer pixels.
  coverageParams: vec4f,
};
${coverageSamplePatternWGSL()}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var texSampler: sampler;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
@group(0) @binding(3) var normalMap: texture_2d<f32>;
@group(0) @binding(4) var metallicMap: texture_2d<f32>;
@group(0) @binding(5) var roughnessMap: texture_2d<f32>;
@group(0) @binding(6) var sceneColor: texture_2d<f32>;
@group(0) @binding(7) var sceneSampler: sampler;
@group(0) @binding(8) var focusMap: texture_2d<f32>;

struct VSIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) prevPosition: vec3f,
};
struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) worldPos: vec3f,
  @location(2) uv: vec2f,
  // Already divided by clip.w: screen coordinates must interpolate affinely.
  @location(3) @interpolate(linear) sceneUv: vec2f,
  @location(4) cameraDepth: f32,
  // Previous clip must be perspective-interpolated then divided in the fragment.
  @location(5) prevClip: vec4f,
  @location(6) currClip: vec4f,
};

fn clipToFramebufferUv(clip: vec4f) -> vec2f {
  let ndc = clip.xy / max(clip.w, 1e-4);
  // Framebuffer UV uses 1-NDC.y (same as sceneUv), not raw NDC.
  return vec2f(ndc.x * 0.5 + 0.5, 1.0 - (ndc.y * 0.5 + 0.5));
}

fn characterMotionPixels(currClip: vec4f, prevClip: vec4f) -> vec2f {
  // Newly visible geometry has no usable previous screen correspondence.
  if (u.motionParams.z < 0.5 || currClip.w <= 1e-4 || prevClip.w <= 1e-4) {
    return vec2f(0.0);
  }
  return (clipToFramebufferUv(currClip) - clipToFramebufferUv(prevClip)) * u.motionParams.xy;
}

@vertex
fn vsMain(input: VSIn) -> VSOut {
  var result: VSOut;
  let wp = u.model * vec4f(input.position, 1.0);
  let clip = u.viewProj * wp;
  result.normal = normalize((u.model * vec4f(input.normal, 0.0)).xyz);
  result.worldPos = wp.xyz;
  result.uv = input.uv;
  result.cameraDepth = clip.w;
  result.currClip = clip;
  let coverage = coverageSampleFramebufferOffset(u.coverageParams.x);
  let width = max(u.motionParams.x, 1.0);
  let height = max(u.motionParams.y, 1.0);
  var rasterClip = clip;
  rasterClip.x = rasterClip.x + (-2.0 * coverage.x / width) * clip.w;
  rasterClip.y = rasterClip.y + (2.0 * coverage.y / height) * clip.w;
  result.position = rasterClip;
  result.sceneUv = vec2f(rasterClip.x / max(rasterClip.w, 1e-4), rasterClip.y / max(rasterClip.w, 1e-4)) * 0.5 + 0.5;
  result.sceneUv.y = 1.0 - result.sceneUv.y;
  if (u.motionParams.z > 0.5) {
    let prevWp = u.prevModel * vec4f(input.prevPosition, 1.0);
    result.prevClip = u.prevViewProj * prevWp;
  } else {
    result.prevClip = clip;
  }
  return result;
}

fn characterMappedNormal(n: vec3f, mapN: vec3f, px: vec3f, py: vec3f,
                         ux: vec2f, uy: vec2f) -> vec3f {
  // Solve position derivatives in UV space. Normalize the inputs first so
  // distance to the camera and UV density do not change degeneracy thresholds.
  let uvScale = max(length(ux), length(uy));
  let pScale = max(length(px), length(py));
  if (uvScale < 1e-20 || pScale < 1e-20) { return n; }
  let dx = ux / uvScale;
  let dy = uy / uvScale;
  let det = dx.x * dy.y - dx.y * dy.x;
  if (abs(det) < 1e-6) { return n; }
  let tx = px / pScale;
  let ty = py / pScale;
  let tangent = (tx * dy.y - ty * dx.y) * sign(det);
  let bitangent = (ty * dx.x - tx * dy.x) * sign(det);
  let projected = tangent - n * dot(n, tangent);
  if (dot(projected, projected) < 1e-12) { return n; }
  let t = normalize(projected);
  let crossB = cross(n, t);
  let handedness = dot(crossB, bitangent);
  if (abs(handedness) < 1e-8) { return n; }
  let b = crossB * sign(handedness);
  return normalize(t * mapN.x + b * mapN.y + n * mapN.z);
}

fn characterReflectionFramebufferUv(eyeUv: vec2f, origin: vec2f,
                                    extent: vec2f, textureSize: vec2f) -> vec2f {
  // Keep the linear filter footprint within this eye, not the neighboring view.
  let lo = origin + vec2f(0.5);
  let hi = origin + max(extent - vec2f(0.5), vec2f(0.5));
  return clamp(origin + eyeUv * extent, lo, hi) / textureSize;
}

fn characterReflectionDepth(point: vec3f) -> vec2f {
  let clip = u.viewProj * vec4f(point, 1.0);
  if (clip.w <= 1e-4) { return vec2f(0.0, -1.0); }
  let eyeUv = clipToFramebufferUv(clip);
  if (any(eyeUv < vec2f(0.0)) || any(eyeUv > vec2f(1.0))) {
    return vec2f(0.0, -1.0);
  }
  let uv = characterReflectionFramebufferUv(eyeUv,
    u.coverageParams.yz, u.motionParams.xy, vec2f(textureDimensions(focusMap)));
  let depth = exp2(textureSampleLevel(focusMap, sceneSampler, uv, 0.0).g) - 1.0;
  if (depth <= 0.0) { return vec2f(0.0, -1.0); }
  return vec2f(length(point) - depth, depth);
}

fn characterReflectedScene(origin: vec3f, direction: vec3f) -> vec4f {
  var previousT = 0.0;
  var previous = characterReflectionDepth(origin);
  var t = 0.03;
  for (var step = 0; step < 32; step++) {
    let point = origin + direction * t;
    let depth = characterReflectionDepth(point);
    // Accept only an observed front-to-back crossing, never the background
    // pixel directly behind the visor. No transmission is evaluated here.
    if (previous.y > 0.0 && depth.y > 0.0 && previous.x < 0.0 && depth.x >= 0.0) {
      var lo = previousT;
      var hi = t;
      for (var refine = 0; refine < 6; refine++) {
        let mid = (lo + hi) * 0.5;
        let sample = characterReflectionDepth(origin + direction * mid);
        if (sample.y <= 0.0) { return vec4f(0.0); }
        if (sample.x < 0.0) { lo = mid; } else { hi = mid; }
      }
      let hit = origin + direction * hi;
      let error = characterReflectionDepth(hit);
      if (error.x > 0.03 + error.y * 0.002) { return vec4f(0.0); }
      let eyeUv = clipToFramebufferUv(u.viewProj * vec4f(hit, 1.0));
      let uv = characterReflectionFramebufferUv(eyeUv,
        u.coverageParams.yz, u.motionParams.xy, vec2f(textureDimensions(sceneColor)));
      return vec4f(textureSampleLevel(sceneColor, sceneSampler, uv, 0.0).rgb, 1.0);
    }
    previousT = t;
    previous = depth;
    t = t * 1.35 + 0.03;
  }
  return vec4f(0.0);
}

fn characterRadiance(input: VSOut) -> vec3f {
  let uv = input.uv;
  let rawAlbedo = textureSample(colorMap, texSampler, uv).rgb;
  let nGeom = normalize(input.normal);
  let rawMapN = textureSample(normalMap, texSampler, uv).rgb * 2.0 - 1.0;
  let mapN = normalize(vec3f(rawMapN.x * 2.0, rawMapN.y * 2.0, rawMapN.z));
  let n = characterMappedNormal(nGeom, mapN, dpdx(input.worldPos), dpdy(input.worldPos),
                               dpdx(uv), dpdy(uv));
  let roughness = clamp(textureSample(roughnessMap, texSampler, uv).r, 0.04, 1.0);
  // Authored dark patches live in the color map. Only treat dark+smooth as glass;
  // do not replace all low-luma texels with a generic visor albedo.
  let albedoLuma = dot(rawAlbedo, vec3f(0.299, 0.587, 0.114));
  let darkMask = 1.0 - smoothstep(0.12, 0.30, albedoLuma);
  let glassMask = 1.0 - smoothstep(0.08, 0.28, roughness);
  let visorMask = darkMask * glassMask;
  let relief = clamp(1.0 - rawMapN.z, 0.0, 1.0);
  let seamShade = clamp((0.66 - roughness) * 0.58 + relief * 0.18, 0.0, 0.22);
  let albedo = clamp(rawAlbedo * vec3f(0.985, 0.988, 0.995) * (1.0 - seamShade), vec3f(0.0), vec3f(1.0));
  // Fragment position is global framebuffer space, including the eye viewport.
  let clampedSceneUV = clamp(input.position.xy / vec2f(textureDimensions(focusMap)), vec2f(0.0), vec2f(1.0));
  let sceneDepthLog = textureSampleLevel(focusMap, sceneSampler, clampedSceneUV, 0.0).g;
  let sceneDepth = exp2(sceneDepthLog) - 1.0;
  if (sceneDepth > 0.0 && length(input.worldPos) > sceneDepth + 0.03) {
    discard;
  }
  // Reserved lighting.w is an opt-in material diagnostic; normal hosts use zero.
  let viewDir = normalize(-input.worldPos);
  if (u.lighting.w > 2.5) {
    return vec3f(max(dot(n, viewDir), 0.0), max(dot(nGeom, viewDir), 0.0), visorMask);
  }
  if (u.lighting.w > 1.5) { return vec3f(visorMask); }
  if (u.lighting.w > 0.5) { return rawAlbedo; }

  let sunDir = normalize(u.sunDir.xyz);
  let ndl = max(dot(n, sunDir), 0.0);
  // Hosts pack raw sun intensity; match the shared ray surface energy scale.
  let sunScale = u.sunDir.w * u.lighting.x * 0.06;
  let sunCol = vec3f(1.0, 0.98, 0.94) * ndl * sunScale;
  let skyAmb = vec3f(0.74, 0.78, 0.84) * u.lighting.y;
  let diffuse = albedo * (sunCol * 0.85 + skyAmb * 1.15) + albedo * 0.015;

  let halfDir = normalize(sunDir + viewDir);
  let ndh = max(dot(n, halfDir), 0.0);
  let specPower = mix(180.0, 28.0, 1.0 - visorMask);
  let specStrength = mix(0.78, 0.025, 1.0 - visorMask);
  let spec = pow(ndh, specPower) * specStrength;

  let R = reflect(-viewDir, n);
  let ndv = max(dot(n, viewDir), 0.0);
  let fresnel = 0.04 + (1.0 - 0.04) * pow(1.0 - ndv, 5.0);
  // Opaque fabric never samples the scene behind it. The dark visor has an
  // absorbing backing, with reflection but no refracted/transmitted lobe.
  var color = diffuse * (1.0 - visorMask * 0.98) + vec3f(spec) * sunCol;
  if (visorMask > 0.01) {
    let reflected = characterReflectedScene(input.worldPos + n * 0.005, R);
    let ambientReflection = skyAmb * (0.5 + 0.5 * max(R.y, 0.0));
    let radiance = mix(ambientReflection,
      reflected.rgb / max(u.displayParams.x, 0.01), reflected.a);
    color += radiance * fresnel * visorMask;
  }
  let localSpecPow = mix(150.0, 24.0, 1.0 - visorMask);
  let localSpecScale = mix(0.45, 0.02, 1.0 - visorMask);
  let localVec0 = u.localLightPos0.xyz - input.worldPos;
  let localDist0 = length(localVec0);
  if (u.localLightPos0.w > 0.001 && localDist0 > 0.04) {
    let lDir = localVec0 / localDist0;
    let localNdl = max(dot(n, lDir), 0.0);
    let localHalf = normalize(lDir + viewDir);
    let localSpec = pow(max(dot(n, localHalf), 0.0), localSpecPow) * localSpecScale;
    let falloff = u.localLightPos0.w / (1.0 + localDist0 * 0.30 + localDist0 * localDist0 * 0.05);
    color = color + albedo * u.localLightColor0.rgb * localNdl * falloff;
    color = color + u.localLightColor0.rgb * localSpec * falloff;
  }
  let localVec1 = u.localLightPos1.xyz - input.worldPos;
  let localDist1 = length(localVec1);
  if (u.localLightPos1.w > 0.001 && localDist1 > 0.04) {
    let lDir = localVec1 / localDist1;
    let localNdl = max(dot(n, lDir), 0.0);
    let localHalf = normalize(lDir + viewDir);
    let localSpec = pow(max(dot(n, localHalf), 0.0), localSpecPow) * localSpecScale;
    let falloff = u.localLightPos1.w / (1.0 + localDist1 * 0.30 + localDist1 * localDist1 * 0.05);
    color = color + albedo * u.localLightColor1.rgb * localNdl * falloff;
    color = color + u.localLightColor1.rgb * localSpec * falloff;
  }
  let localVec2 = u.localLightPos2.xyz - input.worldPos;
  let localDist2 = length(localVec2);
  if (u.localLightPos2.w > 0.001 && localDist2 > 0.04) {
    let lDir = localVec2 / localDist2;
    let localNdl = max(dot(n, lDir), 0.0);
    let localHalf = normalize(lDir + viewDir);
    let localSpec = pow(max(dot(n, localHalf), 0.0), localSpecPow) * localSpecScale;
    let falloff = u.localLightPos2.w / (1.0 + localDist2 * 0.30 + localDist2 * localDist2 * 0.05);
    color = color + albedo * u.localLightColor2.rgb * localNdl * falloff;
    color = color + u.localLightColor2.rgb * localSpec * falloff;
  }
  return max(color, vec3f(0.0));
}

struct FragmentOutput {
  @location(0) color: vec4f,
  @location(1) focus: vec4f,
};

@fragment
fn fsMain(input: VSOut) -> FragmentOutput {
  var out: FragmentOutput;
  var color = characterRadiance(input);
  // Pre-expose linear radiance into rgba16float scene; displayTransfer is once
  // after MB/history. Alpha remains history eligibility (not transparency).
  color = max(color * max(u.lighting.z, 0.01), vec3f(0.0));
  out.color = vec4f(color, 0.0);
  let charDepth = length(input.worldPos);
  let focusDist = max(u.motionParams.w, 0.1);
  let aperture = max(u.displayParams.y, 0.0);
  let focusDelta = abs(charDepth - focusDist) / focusDist;
  let coc = select(0.0, clamp(focusDelta * aperture * 3200.0, 0.0, 32.0), aperture > 0.0001);
  let motionPx = characterMotionPixels(input.currClip, input.prevClip);
  out.focus = vec4f(coc, log2(min(charDepth, 1.0e12) + 1.0), motionPx.x, motionPx.y);
  return out;
}

struct ProCharacterOut {
  @location(0) radiance: vec4f,
  @location(1) hit: vec4f,
  @location(2) material: vec4f,
};

// Compose before optical filtering/display transfer. Depth is ray length,
// not clip.w, and stays float32 at planetary scale.
@fragment
fn fsPro(input: VSOut) -> ProCharacterOut {
  var out: ProCharacterOut;
  let color = characterRadiance(input);
  let distance = length(input.worldPos);
  out.radiance = vec4f(color, log2(1.0 + distance));
  out.hit = vec4f(normalize(input.normal), distance);
  // Character Hit2.rg carries velocity; flags identify its material constants.
  let motionPx = characterMotionPixels(input.currClip, input.prevClip);
  // Bit2 identifies character; bit16 marks radiance written after transport.
  out.material = vec4f(motionPx, 18.0, -1.0);
  return out;
}`;

  const SHADOW_WGSL = `
struct Uniforms {
  viewProj: mat4x4f,
  model: mat4x4f,
  sunDir: vec4f,
  lighting: vec4f,
  localLightPos0: vec4f,
  localLightColor0: vec4f,
  localLightPos1: vec4f,
  localLightColor1: vec4f,
  localLightPos2: vec4f,
  localLightColor2: vec4f,
  shadowPlanePoint: vec4f,
  shadowPlaneNormal: vec4f,
  shadowDirOpacity: vec4f,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(7) var sceneSampler: sampler;
@group(0) @binding(8) var focusMap: texture_2d<f32>;

struct VSIn {
  @location(0) position: vec3f,
};
struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) sceneUv: vec2f,
  @location(1) cameraDepth: f32,
};

@vertex
fn vsMain(input: VSIn) -> VSOut {
  var result: VSOut;
  let wp = u.model * vec4f(input.position, 1.0);
  let planeN = normalize(u.shadowPlaneNormal.xyz);
  var shadowDir = normalize(u.shadowDirOpacity.xyz);
  if (dot(planeN, shadowDir) > 0.0) {
    shadowDir = -shadowDir;
  }
  let denom = dot(planeN, shadowDir);
  if (abs(denom) < 1.0e-4) {
    result.position = vec4f(2.0, 2.0, 2.0, 1.0);
    result.sceneUv = vec2f(2.0, 2.0);
    result.cameraDepth = -1.0;
    return result;
  }
  let t = clamp(dot(planeN, u.shadowPlanePoint.xyz - wp.xyz) / denom, 0.0, 6.0);
  let projected = wp.xyz + shadowDir * t + planeN * 0.008;
  let clip = u.viewProj * vec4f(projected, 1.0);
  result.position = clip;
  result.sceneUv = vec2f(clip.x / max(clip.w, 1e-4), clip.y / max(clip.w, 1e-4)) * 0.5 + 0.5;
  result.sceneUv.y = 1.0 - result.sceneUv.y;
  result.cameraDepth = clip.w;
  return result;
}

@fragment
fn fsMain(input: VSOut) -> @location(0) vec4f {
  let alpha = clamp(u.shadowDirOpacity.w, 0.0, 1.0);
  return vec4f(vec3f(0.0), alpha);
}`;

  window.EngineCharacterShaders = Object.freeze({ surface: VS_WGSL, shadow: SHADOW_WGSL });
})();
