/**
 * Shared surface-motion helpers for ray finish/fragment.
 * Units: (currUv - prevUv) * resolution pixels — identical to post cameraMotionPixels.
 * Positions and previous camera are relative to the CURRENT render origin.
 * Zero velocity is valid; invalid correspondence returns zero (post resetAccum gates blur).
 */
(function () {
  function createRayMotionWGSL() {
    return `
fn motionPrevCamPos() -> vec3f { return u.prevCamPosFov.xyz; }
fn motionPrevFov() -> f32 {
  let fov = u.prevCamPosFov.w;
  return select(uFov(), fov, fov > 0.0);
}
fn motionPrevForward() -> vec3f { return normalize(u.prevCamForward.xyz); }
fn motionPrevRight() -> vec3f { return normalize(u.prevCamRight.xyz); }
fn motionPrevUp() -> vec3f { return normalize(u.prevCamUp.xyz); }
fn motionCorrespondenceValid() -> bool { return u.prevCamForward.w > 0.5; }
fn motionRayYSign() -> f32 { return u.prevCamRight.w; }

fn motionUvFromPixel(pixel: vec2i) -> vec2f {
  // Reconstruct the ray that produced this sample's depth, not the center ray.
  // Both projections use this physical position; jitter is not object velocity.
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  let localPixel = vec2f(pixel) + vec2f(0.5) + coverage - vec2f(uEyeOffsetX(), 0.0);
  return localPixel / uResolution();
}

fn motionProjectToUv(world: vec3f, camPos: vec3f, forward: vec3f, right: vec3f, up: vec3f, fovDeg: f32) -> vec2f {
  let rel = world - camPos;
  let vz = dot(rel, forward);
  if (vz <= 0.01) {
    return vec2f(-10.0);
  }
  let scale = tan(radians(fovDeg) * 0.5);
  let vx = dot(rel, right);
  let vy = dot(rel, up);
  return vec2f(vx / (vz * scale), vy / (vz * scale))
    * vec2f(uResolution().y / uResolution().x, motionRayYSign()) + vec2f(0.5);
}

fn motionPixelToRay(uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovDeg: f32) -> vec3f {
  let screen = (uv - vec2f(0.5)) * vec2f(uResolution().x / uResolution().y, motionRayYSign());
  let scale = tan(radians(fovDeg) * 0.5);
  return normalize(forward + screen.x * scale * right + screen.y * scale * up);
}

fn spherePrevCenterOffset(sphereId: f32) -> vec3f {
  let id = i32(sphereId);
  if (id < 0 || id >= sphereCount()) {
    return vec3f(0.0);
  }
  let s = spheres[id];
  return s.prevCenterPad.xyz - s.centerRadius.xyz;
}

fn surfaceMotionPixels(pixel: vec2i, depth: f32, characterMotion: vec2f, isCharacter: bool, sphereId: f32) -> vec2f {
  if (!motionCorrespondenceValid()) {
    return vec2f(0.0);
  }
  if (isCharacter) {
    // Raster character already emitted total screen velocity into gbufHit2.rg.
    return characterMotion;
  }
  let uv = motionUvFromPixel(pixel);
  var prevUv: vec2f;
  if (depth > 0.0) {
    let ray = motionPixelToRay(uv, uCamForward(), uCamRight(), uCamUp(), uFov());
    let hitPos = uCamPos() + ray * depth;
    let prevWorld = hitPos + spherePrevCenterOffset(sphereId);
    prevUv = motionProjectToUv(
      prevWorld,
      motionPrevCamPos(),
      motionPrevForward(),
      motionPrevRight(),
      motionPrevUp(),
      motionPrevFov()
    );
  } else {
    let ray = motionPixelToRay(uv, uCamForward(), uCamRight(), uCamUp(), uFov());
    prevUv = motionProjectToUv(
      ray,
      vec3f(0.0),
      motionPrevForward(),
      motionPrevRight(),
      motionPrevUp(),
      motionPrevFov()
    );
  }
  if (prevUv.x < -5.0) {
    return vec2f(0.0);
  }
  return (uv - prevUv) * uResolution();
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayMotionWGSL,
  });
})();
