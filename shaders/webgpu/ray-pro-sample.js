(function () {
  function createRayProSampleWGSL() {
    return `
fn proSampleRay(uv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  let rdIdeal = normalize(forward + uv.x * fovScale * right + uv.y * fovScale * up);
  var camPos = uCamPos();
  var rd = rdIdeal;
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
    let focusPoint = uCamPos() + rdIdeal * uFocusDist();
    rd = normalize(focusPoint - camPos);
  }

  let hit = traceScene(camPos, rd);
  var color: vec3f;
  if (hit.t < 0.0) {
    color = getPrimarySkyColor(rd);
  } else if (hit.isRing > 0.5) {
    color = applyProEffects(camPos, rd, uv, hit, hit.color);
  } else {
    let base = shadeHit(camPos, rd, hit);
    color = applyProEffects(camPos, rd, uv, hit, base);
  }
  return proFinishTone(color, uv, forward, right, up, fovScale, hit);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayProSampleWGSL,
  });
})();
