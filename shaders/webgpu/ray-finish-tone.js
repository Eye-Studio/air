(function () {
  function createRayFinishToneWGSL() {
    return `
fn proFinishTone(color: vec3f, uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32, hit1: Hit) -> vec3f {
  var outCol = color;
  outCol = outCol + lensFlare(uv, forward, right, up, fovScale);
  outCol = outCol + emissiveMinPixelGlow(uv, forward, right, up, fovScale, hit1);
  outCol = outCol * max(u.flags2.y, 0.01);
  outCol = outCol / (outCol + vec3f(1.0));
  outCol = pow(max(outCol, vec3f(0.0)), vec3f(0.4545));
  if (!(outCol.x == outCol.x)) { outCol.x = 0.0; }
  if (!(outCol.y == outCol.y)) { outCol.y = 0.0; }
  if (!(outCol.z == outCol.z)) { outCol.z = 0.0; }
  return clamp(outCol, vec3f(0.0), vec3f(10.0));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayFinishToneWGSL,
  });
})();
