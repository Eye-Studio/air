(function () {
  function createRayIndirectEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn indirectMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let staged = textureLoad(fxScratch, pixel);
  var color = staged.rgb;
  var atmosphereDist = staged.a;
  if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5) {
    if (uRenderSolverMode() > 0.5 && hit.t < 80.0 && lineLightCount() < 1) {
      color = color + pathIndirect(camPos, rd, hit, baseUv);
    }
  }
  textureStore(fxTemp, pixel, vec4f(color, atmosphereDist));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayIndirectEntryWGSL,
  });
})();
