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
  return vec2i(
    clamp(pixel.x, 0, i32(dims.x) - 1),
    clamp(pixel.y, 0, i32(dims.y) - 1)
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
  let sampleFx = textureLoad(fxColor, sp).rgb;
  let sampleDepth = proDepthAt(sp);
  let sampleCoc = proCocPixels(sampleDepth);
  let maxCoc = max(centerCoc, sampleCoc);
  let depthDiff = abs(sampleDepth - centerDepth);
  let depthW = 1.0 - smoothstep(0.0, max(maxCoc * 0.35, 0.5), depthDiff * 0.5);
  let offsetLen = length(offsetPx);
  let diskW = 1.0 - smoothstep(maxCoc * 0.92, maxCoc + 0.01, offsetLen);
  let weight = depthW * max(diskW, 0.12);
  return vec4f(sampleFx * weight, weight);
}

fn proScreenDofColor(pixel: vec2i, uv: vec2f, lensDisk: vec2f, dims: vec2u, hit: Hit) -> vec3f {
  let fx = textureLoad(fxColor, pixel).rgb;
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
    for (var i = 0; i < 5; i = i + 1) {
      let fi = f32(i);
      let ang = fi * 2.39996323 + lensDisk.x * 6.2831853;
      let rad = sqrt((fi + 0.5) / 5.0) * centerCoc;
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

  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  let baseUv = proScreenUv(pixel, dims);

  var offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25), vec2f(0.25, -0.25), vec2f(-0.25, 0.25), vec2f(0.25, 0.25)
  );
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
    let uv = baseUv + offsets[i] / uResolution().y;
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
    col = col + proFinishTone(sceneCol, uv, forward, right, up, fovScale, hit);
  }

  col = col / f32(aaSamples);
  focusRadiusPx = focusRadiusPx / f32(aaSamples);

  let crossPx = abs(frag - 0.5 * uResolution());
  let lineHalfPx = 0.70;
  let gapPx = 3.0;
  let lenPx = 7.0;
  let horizontal = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.y)) *
    smoothstep(gapPx - 0.8, gapPx, crossPx.x) *
    (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.x));
  let vertical = (1.0 - smoothstep(lineHalfPx, lineHalfPx + 0.8, crossPx.x)) *
    smoothstep(gapPx - 0.8, gapPx, crossPx.y) *
    (1.0 - smoothstep(lenPx, lenPx + 0.8, crossPx.y));
  let crosshair = max(horizontal, vertical);
  let bgLuma = dot(col, vec3f(0.299, 0.587, 0.114));
  let inverted = 1.0 - col;
  let contrastColor = select(vec3f(0.96), vec3f(0.02), bgLuma > 0.55);
  let crosshairColor = mix(inverted, contrastColor, 0.65);
  col = mix(col, crosshairColor, crosshair * 0.78 * u.flags0.x);

  textureStore(sceneOut, pixel, vec4f(col, 1.0));
  textureStore(focusOut, pixel, vec4f(focusRadiusPx, log2(min(focusDepth, 1.0e12) + 1.0), 0.0, 1.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayFinishDofWGSL,
  });
})();
