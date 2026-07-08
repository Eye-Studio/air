(function () {
  function createRayPrimaryEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn primaryMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let hit = traceScene(camPos, rd);
  storePrimaryHit(pixel, hit);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayPrimaryEntryWGSL,
  });
})();
