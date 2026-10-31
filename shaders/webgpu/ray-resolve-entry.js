(function () {
  function createRayResolveEntryWGSL() {
    return `
@compute @workgroup_size(8, 8)
fn resolveMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let lit = textureLoad(litColor, pixel).rgb;
  textureStore(fxColor, pixel, vec4f(lit, 1.0));
}
`;
  }

  // Explicit startup visualization of stored primary albedo, not final shading.
  function createRayPreviewEntryWGSL() {
    // The shared header has an unused hash caller. Supply its canonical helper
    // without importing intersection resources into this leaf; selection drops it.
    const ray = window.EngineShaderChunks.webgpuRay;
    const range = window.EngineWgslModuleSelector?.functionRange;
    if (typeof range !== 'function') throw Error('Shared preview module selector missing');
    const hash = range(ray.createRayIntersectionsWGSL({ worldGeometry: false }), 'hash').text;
    return `
${hash}
@compute @workgroup_size(8, 8)
fn previewMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let distance = textureLoad(gbufHit0, pixel).w;
  var color = vec3f(0.0);
  if (distance >= 0.0) {
    color = textureLoad(gbufHit1, pixel).rgb;
  }
  textureStore(fxColor, pixel, vec4f(color, packAtmosphereDistance(distance)));
}
`;
  }

  // Temporary opaque primary-transmission state, not Ring/Water equivalence.
  function createRayTransmissionFallbackEntryWGSL() {
    const range = window.EngineWgslModuleSelector?.functionRange;
    if (typeof range !== 'function') throw Error('Shared transmission fallback module selector missing');
    const hash = range(createRayPreviewEntryWGSL(), 'hash').text;
    return `
${hash}
@compute @workgroup_size(8, 8)
fn transmissionFallbackMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let lit = textureLoad(litColor, pixel).rgb;
  let distance = textureLoad(gbufHit0, pixel).w;
  textureStore(fxScratch, pixel, vec4f(lit, packAtmosphereDistance(distance)));
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayResolveEntryWGSL,
    createRayPreviewEntryWGSL,
    createRayTransmissionFallbackEntryWGSL,
  });
})();
