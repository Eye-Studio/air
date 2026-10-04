(function () {
  function createRaySpecularEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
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
  if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5) {
    color = applySpecularReflection(camPos, rd, baseUv, hit, lit);
    atmosphereDist = hit.t;
  } else if (hit.t >= 0.0) {
    color = textureLoad(fxScratch, pixel).rgb;
    atmosphereDist = unpackAtmosphereDistance(textureLoad(fxScratch, pixel).a);
  }
  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRaySpecularEntryWGSL,
  });
})();
