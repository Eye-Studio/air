(function () {
  function createRayGlassTileWGSL() {
    return `
struct GlassTileParams { origin: vec2u, extent: vec2u, }
@group(2) @binding(1) var<uniform> glassTile: GlassTileParams;

fn glassTilePixel(gid: vec3u) -> vec2i {
  if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { return vec2i(-1, -1); }
  return proPixelCoord(vec3u(gid.xy + glassTile.origin, 0u));
}

fn glassTileRecordIndex(gid: vec3u) -> u32 {
  return gid.y * glassTile.extent.x + gid.x;
}
`;
  }
  function replaceOnce(source, marker, replacement) {
    if (source.split(marker).length !== 2) throw new Error(`Tiled stage marker changed: ${marker}`);
    return source.replace(marker, replacement);
  }

  // Pure assembly shared by hosts; resource allocation remains in the RHI.
  function createTiledTransport(base, stages, label) {
    if (!Array.isArray(stages) || stages.length === 0 || new Set(stages).size !== stages.length
      || stages.some(name => typeof name !== 'string' || !name) || typeof label !== 'string' || !label) {
      throw new Error('Invalid tiled transport stage definition');
    }
    if (!base?.files || !base?.manifest || Object.keys(base.files).length !== stages.length
      || stages.some(name => typeof base.files[name] !== 'string')) {
      throw new Error(`Expected ${stages.length} ${label} continuation stages`);
    }
    if (!Number.isSafeInteger(base.manifest.bytesPerPixel) || base.manifest.bytesPerPixel <= 0
      || base.manifest.bytesPerPixel % 16 !== 0) throw new Error(`Invalid ${label} continuation record stride`);
    const files = Object.fromEntries(stages.map(name => [name, createRayGlassTileWGSL()
      + replaceOnce(replaceOnce(base.files[name], 'let pixel = proPixelCoord(gid);', 'let pixel = glassTilePixel(gid);'),
        'let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);', 'let recordIndex = glassTileRecordIndex(gid);')]));
    return { files, manifest: { ...base.manifest,
      tileABI: { group: 2, binding: 1, type: 'uniform', bytes: 16, dynamicOffset: true,
        fields: ['localOriginX', 'localOriginY', 'width', 'height'], defaultExtent: [128, 128] },
      execution: `For each tile: ${stages.join(' -> ')}; one immutable aligned parameter snapshot per view, shared bounded scratch reused only after composition.` } };
  }
  function createTiledGlassTransport(base) {
    return createTiledTransport(base,
      ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl', 'glass-compose.wgsl'], 'glass');
  }
  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayGlassTileWGSL, createTiledTransport, createTiledGlassTransport });
})();
