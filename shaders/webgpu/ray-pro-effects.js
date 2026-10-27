(function () {
  function createRayProEffectsWGSL() {
    return `
fn applyProEffects(camPos: vec3f, rd: vec3f, uv: vec2f, hit1: Hit, baseColor: vec3f) -> vec3f {
  if (hit1.t < 0.0) {
    return baseColor;
  }
  var atmosphereDist = hit1.t;
  var color = baseColor;
  if (hit1.isRing > 0.5) {
    let glass = composeGlassColor(camPos, rd, hit1);
    color = glass.rgb;
    atmosphereDist = glass.a;
  } else {
    color = applyProEffectsReflect(camPos, rd, uv, hit1, baseColor);
  }
  return applyProEffectsAtmos(rd, hit1, color, atmosphereDist, false);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayProEffectsWGSL,
  });
})();
