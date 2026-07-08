(function () {
  function createRayEffectsEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn effectsMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let lit = textureLoad(litColor, pixel).rgb;
  var color = lit;
  if (hit.t >= 0.0) {
    color = applyProEffects(camPos, rd, baseUv, hit, lit);
  }
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayEffectsEntryWGSL,
  });
})();
