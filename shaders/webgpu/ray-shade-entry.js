(function () {
  function createRayShadeEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn directMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  var lit = vec3f(0.0);
  if (hit.t < 0.0) {
    lit = getPrimarySkyColor(rd);
  } else if (hit.isWater > 0.5) {
    lit = composeWaterColor(camPos, rd, hit).rgb;
  } else if (hit.isRing > 0.5) {
    lit = hit.color;
  } else {
    lit = shadeHit(camPos, rd, hit);
  }
  lit = attenuatePrimaryWater(camPos, hit, lit);
  textureStore(litColor, pixel, vec4f(lit, 1.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayShadeEntryWGSL,
  });
})();
