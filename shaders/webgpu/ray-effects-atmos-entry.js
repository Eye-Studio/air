(function () {
  function createRayEffectsAtmosEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn atmosphereMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let staged = textureLoad(fxTemp, pixel);
  let color = applyProEffectsAtmos(rd, hit, staged.rgb, staged.a);
  textureStore(fxColor, pixel, vec4f(color, 1.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayEffectsAtmosEntryWGSL,
  });
})();
