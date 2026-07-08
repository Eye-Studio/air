(function () {
  function createRayEffectsFastEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn effectsFastMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let lit = textureLoad(litColor, pixel).rgb;
  textureStore(fxColor, pixel, vec4f(lit, 1.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayEffectsFastEntryWGSL,
  });
})();
