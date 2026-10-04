(function () {
  function createRayEffectsReflectEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn effectsReflectMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let lit = textureLoad(litColor, pixel).rgb;
  var color = lit;
  var atmosphereDist = hit.t;
  if (hit.t >= 0.0) {
    if (hit.isRing > 0.5) {
      let glass = composeGlassColor(camPos, rd, hit);
      color = glass.rgb;
      atmosphereDist = glass.a;
    } else {
      color = applyProEffectsReflect(camPos, rd, baseUv, hit, lit);
    }
  }
  textureStore(fxScratch, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayEffectsReflectEntryWGSL,
  });
})();
