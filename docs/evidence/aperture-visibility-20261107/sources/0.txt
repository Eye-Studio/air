(function () {
  function createRayPrimaryEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn traceMain(@builtin(global_invocation_id) gid: vec3u) {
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

  function createRayApertureVisibilityEntryWGSL() {
    return `
// Immutable per-view sample and demand mask; outputs belong to a separate layer.
@group(2) @binding(0) var<uniform> apertureSample: vec4f;
@group(2) @binding(1) var apertureDemand: texture_2d<u32>;
@compute @workgroup_size(8, 8)
fn apertureVisibilityMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.z != 0u || apertureSample.z != 1.0 || apertureSample.w != 0.0 ||
      !(dot(apertureSample.xy, apertureSample.xy) <= 1.0) ||
      !(uAperture() > 0.0001) || !(uFocusDist() > 0.0)) { return; }
  let viewSize = vec2u(uResolution());
  if (any(gid.xy >= viewSize) || any(textureDimensions(apertureDemand) != (viewSize + 7u) / 8u)) { return; }
  if ((textureLoad(apertureDemand, vec2i(gid.xy / 8u), 0).r & 1u) == 0u) { return; }
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (any(vec2u(pixel) >= dims) || any(textureDimensions(gbufHit1) != dims) ||
      any(textureDimensions(gbufHit2) != dims) || any(textureDimensions(gbufHit3) != dims)) { return; }
  let baseUv = proScreenUv(pixel, dims);
  // The central aperture point is exactly the ordinary pinhole ray: avoid
  // renormalizing it through the focus point and changing metric hit bits.
  let opticalOn = select(0.0, 1.0, any(apertureSample.xy != vec2f(0.0)));
  let origin = proCameraPos(baseUv, apertureSample.xy, opticalOn);
  let direction = proCameraRay(baseUv, apertureSample.xy, opticalOn);
  storePrimaryHit(pixel, traceScene(origin, direction));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayPrimaryEntryWGSL, createRayApertureVisibilityEntryWGSL,
  });
})();
