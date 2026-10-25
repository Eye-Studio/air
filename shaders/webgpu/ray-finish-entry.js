(function () {
  function createRayFinishDofWGSL() {
    return `
fn proDepthAt(pixel: vec2i) -> f32 {
  return textureLoad(gbufHit0, pixel).w;
}

fn proCocPixels(depth: f32) -> f32 {
  if (uAperture() <= 0.0001) { return 0.0; }
  let focusDelta = abs(depth - uFocusDist()) / max(uFocusDist(), 0.1);
  return clamp(focusDelta * uAperture() * 3200.0, 0.0, 32.0);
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
  let sampleCoc = proCocPixels(sampleDepth);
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
  let centerCoc = proCocPixels(centerDepth);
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

@compute @workgroup_size(8, 8)
fn outputDofMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }

  let baseUv = proScreenUv(pixel, dims);

  var aaSamples = 1;
  if (u.flags2.z > 0.5 && u.flags1.w < 0.5) { aaSamples = 4; }

  let hit = loadPrimaryHit(pixel);
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  var col = vec3f(0.0);
  var focusRadiusPx = 0.0;
  var focusDepth = select(1.0e6, hit.t, hit.t > 0.0);

  for (var i = 0; i < 4; i = i + 1) {
    if (i >= aaSamples) { break; }
    let uv = proOpticsSampleUv(baseUv, i, aaSamples);
    var lensDisk = vec2f(0.0);
    if (u.flags1.w > 1.5 && uAperture() > 0.0001) {
      let noiseSeed = dofNoiseSeed(uv, vec2f(11.7, 29.3));
      let baseRand = hash(noiseSeed);
      let r2 = hash(noiseSeed + vec2f(43.1, 7.9));
      let lensR = sqrt(baseRand);
      let theta = r2 * 6.2831853;
      lensDisk = lensR * vec2f(cos(theta), sin(theta));
    }
    if (u.flags1.w > 2.5 && uAperture() > 0.0001) {
      focusRadiusPx = focusRadiusPx + proCocPixels(focusDepth);
    }
    let sceneCol = proScreenDofColor(pixel, uv, lensDisk, dims, hit);
    col = col + finishOptics(sceneCol, uv, forward, right, up, fovScale, hit);
  }

  col = col / f32(aaSamples);
  focusRadiusPx = focusRadiusPx / f32(aaSamples);
  // Crosshair is a display overlay — applied after linear MB in blit, not here.

  textureStore(sceneOut, pixel, vec4f(col, proHistoryEligibility(pixel, hit)));
  proStoreFocus(pixel, hit, focusRadiusPx);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayFinishDofWGSL,
  });
})();
