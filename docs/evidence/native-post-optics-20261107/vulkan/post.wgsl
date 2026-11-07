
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
  rayYSign: f32,
  camPos: vec3f,
  previousFov: f32,
  camForward: vec3f,
  coveragePhase: f32, // 0 ordinary; 1 sample optics; 2 resolved presentation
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
  // Full-target pixel rect for this view: xy inclusive min, zw exclusive max.
  // Hosts write actual drawView rectangles (mono = full target).
  viewRect: vec4f,
};

// Tile size for velocity max / neighbor-max. With ±4-tile dilation covers 64px blur.
const TILE_SIZE: i32 = 16;
// Strength 1 = half-frame TOTAL shutter: endpoints at +/- velocity * 0.25.
const SHUTTER_HALF: f32 = 0.25;

@group(0) @binding(0) var sourceTex: texture_2d<f32>;
@group(0) @binding(1) var outputTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> post: PostUniforms;
@group(0) @binding(3) var previousTex: texture_2d<f32>;
@group(0) @binding(4) var accumTex: texture_2d<f32>;
@group(0) @binding(5) var focusTex: texture_2d<f32>;
@group(0) @binding(6) var velTileTex: texture_2d<f32>;
@group(0) @binding(7) var velTileAltTex: texture_2d<f32>;

fn viewMinI() -> vec2i {
  return vec2i(i32(post.viewRect.x), i32(post.viewRect.y));
}

fn viewMaxInclusive() -> vec2i {
  return vec2i(i32(post.viewRect.z) - 1, i32(post.viewRect.w) - 1);
}

fn inView(p: vec2i) -> bool {
  return p.x >= i32(post.viewRect.x) && p.y >= i32(post.viewRect.y)
    && p.x < i32(post.viewRect.z) && p.y < i32(post.viewRect.w);
}

fn clampToView(p: vec2i) -> vec2i {
  return clamp(p, viewMinI(), viewMaxInclusive());
}

fn loadClamped(p: vec2i) -> vec4f {
  return textureLoad(sourceTex, clampToView(p), 0);
}

fn loadPreviousClamped(p: vec2i) -> vec4f {
  return textureLoad(previousTex, clampToView(p), 0);
}

fn loadAccumClamped(p: vec2i) -> vec4f {
  return textureLoad(accumTex, clampToView(p), 0);
}

fn loadFocusClamped(p: vec2i) -> vec4f {
  return textureLoad(focusTex, clampToView(p), 0);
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
  let screen = (uv - vec2f(0.5)) * vec2f(post.size.x / post.size.y, post.rayYSign);
  return normalize(forward + screen.x * fovScale() * right + screen.y * fovScale() * up);
}

fn projectToUv(world: vec3f, camPos: vec3f, forward: vec3f, right: vec3f, up: vec3f) -> vec2f {
  let rel = world - camPos;
  let vz = dot(rel, forward);
  if (vz <= 0.01) {
    return vec2f(-10.0);
  }
  let previousFov = select(post.fov, post.previousFov, post.previousFov > 0.0);
  let scale = tan(radians(previousFov) * 0.5);
  let vx = dot(rel, right);
  let vy = dot(rel, up);
  return vec2f(vx / (vz * scale), vy / (vz * scale))
    * vec2f(post.size.y / post.size.x, post.rayYSign) + vec2f(0.5);
}

fn cameraMotionPixels(uv: vec2f, depth: f32) -> vec2f {
  let ray = pixelToRay(uv, post.camForward, post.camRight, post.camUp);
  var prevUv: vec2f;
  if (depth > 0.0) {
    let world = post.camPos + ray * depth;
    prevUv = projectToUv(world, post.prevCamPos, post.prevForward, post.prevRight, post.prevUp);
  } else {
    // A sky direction responds to rotation/zoom, never camera translation.
    prevUv = projectToUv(ray, vec3f(0.0), post.prevForward, post.prevRight, post.prevUp);
  }
  if (prevUv.x < -5.0) {
    return vec2f(0.0);
  }
  return (uv - prevUv) * post.size;
}

fn tileDims() -> vec2i {
  return vec2i(
    max((i32(post.size.x) + TILE_SIZE - 1) / TILE_SIZE, 1),
    max((i32(post.size.y) + TILE_SIZE - 1) / TILE_SIZE, 1),
  );
}

fn loadTileCoord(p: vec2i) -> vec2i {
  let tiles = tileDims();
  return clamp(p / TILE_SIZE, vec2i(0), tiles - vec2i(1));
}

fn loadTileSample(p: vec2i) -> vec4f {
  return textureLoad(velTileTex, loadTileCoord(p), 0);
}

fn loadTileAltSample(p: vec2i) -> vec4f {
  return textureLoad(velTileAltTex, loadTileCoord(p), 0);
}

fn clampShutterVel(vel: vec2f, strength: f32) -> vec2f {
  var velPx = vel * (strength * SHUTTER_HALF);
  let len = length(velPx);
  let maxLen = mix(20.0, 64.0, strength);
  if (len > maxLen) {
    velPx = velPx * (maxLen / len);
  }
  return velPx;
}

// True when sampleVel's centered shutter segment covers offset from sample → center.
fn shutterCovers(offsetPx: vec2f, sampleVel: vec2f, strength: f32) -> f32 {
  let support = sampleVel * (strength * SHUTTER_HALF);
  let supportLen = length(support);
  if (supportLen < 1.0e-4) {
    return select(0.0, 1.0, length(offsetPx) < 0.75);
  }
  let axis = support / supportLen;
  let along = dot(offsetPx, axis);
  let lateral = length(offsetPx - axis * along);
  let halfSpan = supportLen;
  let alongOk = 1.0 - smoothstep(halfSpan, halfSpan + 1.75, abs(along));
  let latOk = 1.0 - smoothstep(1.35, 2.75, lateral);
  return alongOk * latOk;
}

// One nearest-neighbor shutter tap. Returns rgb + motion-cover (a). Nearest loads
// keep static occluders sharp; callers integrate continuous shutter positions.
fn shutterTapAt(
  color: vec3f,
  p: vec2i,
  depth: f32,
  centerVel: vec2f,
  centerLen: f32,
  strength: f32,
  sampleP: vec2i,
) -> vec4f {
  let sampleColor = loadClamped(sampleP).rgb;
  let sampleFocus = loadFocusClamped(sampleP);
  let sampleDepth = decodeDepth(sampleFocus.g);
  let sampleVel = sampleFocus.ba;
  let sampleLen = length(sampleVel);
  let offsetPx = vec2f(f32(p.x - sampleP.x), f32(p.y - sampleP.y));

  if (sampleP.x == p.x && sampleP.y == p.y) {
    return vec4f(color, 0.0);
  }

  var cover = shutterCovers(offsetPx, sampleVel, strength);
  var bgFill = 0.0;
  // Moving center composites static/slow BG along its own exposure path.
  if (cover < 0.02 && centerLen >= 0.35) {
    let pathCover = shutterCovers(offsetPx, centerVel, strength);
    let isBg = sampleLen < max(centerLen * 0.35, 0.35);
    let notNearer = sampleDepth <= 0.0 || depth <= 0.0 || sampleDepth >= depth * 0.92;
    if (pathCover > 0.02 && isBg && notNearer) {
      cover = pathCover;
      bgFill = 1.0;
    }
  }
  if (cover < 0.02) {
    return vec4f(color, 0.0);
  }

  var depthOk = 1.0;
  if (bgFill > 0.5) {
    if (depth > 0.0 && sampleDepth > 0.0 && sampleDepth < depth * 0.92) {
      depthOk = 0.0;
    }
  } else {
    depthOk = 1.0 - smoothstep(0.12, 0.42, abs(sampleDepth - depth) / max(depth, 0.1));
    if (depth <= 0.0) {
      depthOk = select(0.0, 1.0, sampleDepth <= 0.0);
    } else if (sampleDepth > 0.0 && sampleDepth < depth * 0.92 && sampleLen < 0.35) {
      depthOk = 0.0;
    } else if (sampleDepth > 0.0 && sampleDepth < depth) {
      // Opaque moving foreground covers farther geometry without depth fading.
      depthOk = 1.0;
    } else if (sampleDepth > depth * 1.05 && depth > 0.0 && centerLen < 0.35) {
      depthOk = 0.0;
    } else if (sampleDepth > depth * 1.05 && depth > 0.0) {
      depthOk = depthOk * 0.2;
    }
  }
  let w = cover * depthOk;
  if (w < 0.02) {
    return vec4f(color, 0.0);
  }
  return vec4f(sampleColor * w + color * (1.0 - w), w);
}

// Equal-time gather along one shutter axis. Returns rgb + motion-cover weight so
// dual-axis combine can prefer the axis that actually found FG (never 50/50
// average that halves lone-object energy when a second tile axis exists).
// Short shutters integrate 25-step floor/ceil weights onto unique integer axis
// pixels (one nearest load each). Long shutters keep the same 25-step 2-tap
// kernel. This is not a nearest-only quality mode and does not change STEPS.
fn gatherShutterAxis(
  color: vec3f,
  p: vec2i,
  depth: f32,
  centerVel: vec2f,
  centerLen: f32,
  axisVel: vec2f,
  strength: f32,
) -> vec4f {
  var velPx = clampShutterVel(axisVel, strength);
  let velLen = length(velPx);
  if (velLen < 0.35) {
    return vec4f(color, 0.0);
  }
  let axis = velPx / velLen;
  const STEPS = 25;
  var sum = vec3f(0.0);
  var wsum = 0.0;
  var coverSum = 0.0;
  let kMin = floor(-velLen);
  let kMax = ceil(velLen);
  let unique = i32(kMax - kMin) + 1;
  if (unique <= STEPS) {
    var axisW = array<f32, 25>();
    for (var s = 0; s < STEPS; s = s + 1) {
      let u = -1.0 + 2.0 * (f32(s) + 0.5) / f32(STEPS);
      let along = u * velLen;
      let a0 = floor(along);
      let t = along - a0;
      let i0 = i32(a0 - kMin);
      let i1 = i0 + 1;
      if (i0 >= 0 && i0 < STEPS) {
        axisW[i0] = axisW[i0] + (1.0 - t);
      }
      if (i1 >= 0 && i1 < STEPS) {
        axisW[i1] = axisW[i1] + t;
      }
    }
    var lastP = p + vec2i(99999);
    var lastTap = vec4f(color, 0.0);
    for (var i = 0; i < STEPS; i = i + 1) {
      if (i >= unique) {
        break;
      }
      let W = axisW[i];
      if (W < 1.0e-6) {
        continue;
      }
      let k = kMin + f32(i);
      let sampleP = p + vec2i(round(axis * k));
      var tap = lastTap;
      if (sampleP.x != lastP.x || sampleP.y != lastP.y) {
        tap = shutterTapAt(color, p, depth, centerVel, centerLen, strength, sampleP);
        lastP = sampleP;
        lastTap = tap;
      }
      sum = sum + tap.rgb * W;
      wsum = wsum + W;
      coverSum = coverSum + tap.a * W;
    }
    return vec4f(sum / max(wsum, 0.001), coverSum);
  }
  for (var i = 0; i < STEPS; i = i + 1) {
    let u = -1.0 + 2.0 * (f32(i) + 0.5) / f32(STEPS);
    let along = u * velLen;
    let a0 = floor(along);
    let t = along - a0;
    let p0 = p + vec2i(round(axis * a0));
    let p1 = p + vec2i(round(axis * (a0 + 1.0)));
    var stepRgb = vec3f(0.0);
    var stepCover = 0.0;
    if (p0.x == p1.x && p0.y == p1.y) {
      let tap = shutterTapAt(color, p, depth, centerVel, centerLen, strength, p0);
      stepRgb = tap.rgb;
      stepCover = tap.a;
    } else {
      let t0 = shutterTapAt(color, p, depth, centerVel, centerLen, strength, p0);
      let t1 = shutterTapAt(color, p, depth, centerVel, centerLen, strength, p1);
      stepRgb = t0.rgb * (1.0 - t) + t1.rgb * t;
      stepCover = t0.a * (1.0 - t) + t1.a * t;
    }
    sum = sum + stepRgb;
    wsum = wsum + 1.0;
    coverSum = coverSum + stepCover;
  }
  return vec4f(sum / max(wsum, 0.001), coverSum);
}

// Dual-tile shutter reconstruction. Dominant + non-collinear second velocity come
// from low-res tile/neighbor targets (not a per-pixel 3x3 alt-axis search).
// Strength 1 = half-frame TOTAL: endpoints at +/- velocity * 0.25.
// Alpha here is history safety, not opacity: gathered moving radiance cannot
// reuse same-pixel history even when the receiving background itself is still.
fn velocityMotionBlur(color: vec3f, p: vec2i, depth: f32, focusSample: vec4f) -> vec4f {
  let strength = clamp(post.motionBlurStrength, 0.0, 1.0);
  if (strength < 0.001 || post.resetAccum > 0.5) {
    return vec4f(color, 1.0);
  }
  // focus.ba carries total surface velocity in pixels. Zero is valid (static under
  // a locked camera); never substitute cameraMotionPixels on a zero vector.
  let centerVel = focusSample.ba;
  let centerLen = length(centerVel);
  let tileSample = loadTileSample(p);
  let tileAltSample = loadTileAltSample(p);
  let tileVel = tileSample.xy;
  let tileAltVel = tileAltSample.xy;
  let tileLen = length(tileVel);
  let tileAltLen = length(tileAltVel);
  let tileDepth = decodeDepth(tileSample.z);
  let tileAltDepth = decodeDepth(tileAltSample.z);
  if (tileLen < 0.35 && tileAltLen < 0.35 && centerLen < 0.35) {
    return vec4f(color, 1.0);
  }
  // Near stationary occluder: far tile motion must not smear through it.
  var nearestTileDepth = 0.0;
  if (tileLen >= 0.35) {
    nearestTileDepth = tileDepth;
  }
  if (tileAltLen >= 0.35 && (nearestTileDepth <= 0.0 || (tileAltDepth > 0.0 && tileAltDepth < nearestTileDepth))) {
    nearestTileDepth = tileAltDepth;
  }
  if (centerLen < 0.35 && depth > 0.0 && nearestTileDepth > depth * 1.08) {
    return vec4f(color, 1.0);
  }

  // Moving pixel: gather only along its own shutter path (energy-safe; a second
  // non-collinear tile velocity from another object must not dilute this).
  if (centerLen >= 0.35) {
    return vec4f(gatherShutterAxis(color, p, depth, centerVel, centerLen, centerVel, strength).rgb, 0.0);
  }

  // Static pixel: cover-weighted dual-axis combine from dilated tile velocities.
  let g0 = gatherShutterAxis(color, p, depth, centerVel, centerLen, tileVel, strength);
  let g1 = gatherShutterAxis(color, p, depth, centerVel, centerLen, tileAltVel, strength);
  let w0 = g0.a;
  let w1 = g1.a;
  if (w0 + w1 < 0.01) {
    return vec4f(color, 1.0);
  }
  return vec4f((g0.rgb * w0 + g1.rgb * w1) / (w0 + w1), 0.0);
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
  // View-local: never write or sample sibling stereo/compare rects.
  if (!inView(p)) {
    return;
  }

  let center = loadClamped(p);
  if (post.skipScene > 0.5) {
    var prevP = p;
    if (post.fgMode > 1.5 && post.resetAccum < 0.5) {
      prevP = p - vec2i(round(post.motion));
    }
    let generated = loadPreviousClamped(prevP);
    let history = loadAccumClamped(p);
    let alpha = clamp(post.frameAlpha, 0.0, 1.0);
    var outColor = generated;
    if (post.resetAccum < 0.5 && alpha < 0.999 && generated.a > 0.5 && history.a > 0.5) {
      outColor = vec4f(mix(history.rgb, generated.rgb, alpha), generated.a);
    }
    textureStore(outputTex, p, outColor);
    return;
  }

  var color = center.rgb;
  let centerFocus = loadFocusClamped(p);
  // This accumulator has no reprojection. Reject actual screen motion rather
  // than blending a moving surface with an unrelated previous pixel. Ignore
  // sub-hundredth-pixel projection noise; velocity is in render pixels/frame.
  var historyEligibility = center.a;
  if (dot(centerFocus.ba, centerFocus.ba) > 0.0001) {
    historyEligibility = 0.0;
  }
  let centerCoc = clamp(centerFocus.r, 0.0, 32.0);
  let centerDepth = decodeDepth(centerFocus.g);
  let centerLogDepth = centerFocus.g;
  if (post.coveragePhase < 1.5 && post.pathDenoise > 0.5) {
    let denoised = pathDenoiseColor(p, color, centerFocus);
    color = mix(color, denoised, 0.72);
  }
  if (post.coveragePhase < 1.5 && post.dofMode > 2.5 && centerCoc > 0.1) {
    let denoiseRadius = clamp(centerCoc * 0.08 + 0.75, 0.75, 2.25);
    var filtered = color;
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
  if (post.coveragePhase < 1.5 && post.motionBlurStrength > 0.001) {
    let shutter = velocityMotionBlur(color, p, centerDepth, centerFocus);
    color = shutter.rgb;
    historyEligibility = historyEligibility * shutter.a;
  }
  let alpha = clamp(post.frameAlpha, 0.0, 1.0);
  if (post.coveragePhase != 1.0 && post.mode > 0.5 && post.sharpness > 0.001) {
    let left = loadClamped(p + vec2i(-1, 0)).rgb;
    let right = loadClamped(p + vec2i(1, 0)).rgb;
    let up = loadClamped(p + vec2i(0, -1)).rgb;
    let down = loadClamped(p + vec2i(0, 1)).rgb;
    let blur = (left + right + up + down) * 0.25;
    // Linear HDR path: do not clamp to display white before blit transfer.
    color = max(color + (color - blur) * post.sharpness * 1.35, vec3f(0.0));
  }
  // Persist the CURRENT eligibility, never blend the mask. Checking both
  // frames rejects moving surfaces and the background they just uncovered.
  // History stays LINEAR; displayTransfer runs once in blit/presentation.
  let current = vec4f(color, historyEligibility);
  let history = loadAccumClamped(p);
  var outColor = current;
  // Fractional coverage is a mixed surface, not a history-safe background.
  if (post.coveragePhase != 1.0 && post.resetAccum < 0.5 && alpha < 0.999 && current.a > 0.999 && history.a > 0.999) {
    outColor = vec4f(mix(history.rgb, current.rgb, alpha), current.a);
  }
  textureStore(outputTex, p, outColor);
}
