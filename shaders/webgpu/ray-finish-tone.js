(function () {
  function createRayFinishToneWGSL({ resolvedRadiance = false } = {}) {
    if (typeof resolvedRadiance !== 'boolean') throw TypeError('Resolved radiance must be boolean');
    const source = `
fn proLateRasterFlag(flags: f32) -> f32 {
  return f32(i32(flags + 0.01) / 16) % 2.0;
}
fn proHistoryEligibility(pixel: vec2i, hit: Hit) -> f32 {
  return select(1.0 - hit.isCharacter, 0.0, proRasterRigidFlag(textureLoad(gbufHit2, pixel).b));
}
fn proOutputRadiance(pixel: vec2i) -> vec3f {
  let color = textureLoad(fxColor, pixel).rgb;
  let hit = loadPrimaryHit(pixel);
  let flags = textureLoad(gbufHit2, pixel).b;
  let lateRaster = proLateRasterFlag(flags);
  return attenuateLateRasterCharacter(uCamPos(), hit.t, lateRaster, color);
}

// Optics stay linear. Exposure may be applied here (per-view) so blur/history
// see exposure-scaled radiance; Reinhard+gamma happen once in displayTransfer.
fn finishOptics(color: vec3f, uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32, hit1: Hit) -> vec3f {
  var outCol = color;
  outCol = outCol + lensFlare(uv, forward, right, up, fovScale);
  outCol = outCol + emissiveMinPixelGlow(uv, forward, right, up, fovScale, hit1);
  outCol = outCol * max(u.flags2.y, 0.01);
  if (!(outCol.x == outCol.x)) { outCol.x = 0.0; }
  if (!(outCol.y == outCol.y)) { outCol.y = 0.0; }
  if (!(outCol.z == outCol.z)) { outCol.z = 0.0; }
  return max(outCol, vec3f(0.0));
}

// Final display transfer — call once after linear MB + temporal history.
fn displayTransfer(color: vec3f) -> vec3f {
  var outCol = color / (color + vec3f(1.0));
  outCol = pow(max(outCol, vec3f(0.0)), vec3f(0.4545));
  if (!(outCol.x == outCol.x)) { outCol.x = 0.0; }
  if (!(outCol.y == outCol.y)) { outCol.y = 0.0; }
  if (!(outCol.z == outCol.z)) { outCol.z = 0.0; }
  return clamp(outCol, vec3f(0.0), vec3f(1.0));
}

// Compat alias for ray-pro-sample and older call sites: optics only, not display.
fn proFinishTone(color: vec3f, uv: vec2f, forward: vec3f, right: vec3f, up: vec3f, fovScale: f32, hit1: Hit) -> vec3f {
  return finishOptics(color, uv, forward, right, up, fovScale, hit1);
}
`;
    if (!resolvedRadiance) return source;
    const original = `fn proOutputRadiance(pixel: vec2i) -> vec3f {
  let color = textureLoad(fxColor, pixel).rgb;
  let hit = loadPrimaryHit(pixel);
  let flags = textureLoad(gbufHit2, pixel).b;
  let lateRaster = proLateRasterFlag(flags);
  return attenuateLateRasterCharacter(uCamPos(), hit.t, lateRaster, color);
}`;
    if (source.split(original).length !== 2) throw Error('Resolved output radiance source changed');
    return source.replace(original, `fn proOutputRadiance(pixel: vec2i) -> vec3f {
  return textureLoad(fxColor, pixel).rgb;
}`);
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayFinishToneWGSL,
  });
})();
