/** Approximate camera sky-view atmosphere LUT. No ordinary renderer admission. */
(function () {
  const ATMOSPHERE_ANCHOR = '  let atmosphere = integrateAtmosphere(rd, -1.0);';
  const RESOLVED_ANCHOR = '  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);';
  const ATMOSPHERE_SAMPLE =
    '  let atmosphere = sampleSkyViewLut(rd);';
  const NAME_COLLISION = /\b(?:skyViewLutMain|skyViewLutOutput|skyViewLutTexture|skyViewLutSampler|skyViewLutUv|skyViewLutDirection|skyViewLutHorizonTheta|sampleSkyViewLut)\b/;
  const SKY_FRAME_MARK = /\b(?:SkyFrame|skyFrameMain|skyFrameOutput|skyFrameData)\b/;

  function replaceExactlyOnce(source, before, after) {
    const parts = source.split(before);
    if (parts.length !== 2) throw Error('Sky view LUT policy changed: ' + before.trim());
    return parts.join(after);
  }

  function createSkyViewLutMappingWGSL() {
    return `
fn skyViewLutHorizonTheta() -> f32 {
  let h = max(uCameraHeight(), 0.0);
  let R = max(uGravityBodyRadius(), 1.0);
  return acos(clamp(-sqrt(h * (2.0 * R + h)) / (R + h), -1.0, 1.0));
}
fn skyViewLutUv(rd: vec3f) -> vec2f {
  let up = normalize(uCamPos() - uBodyCenter());
  var east = cross(up, vec3f(0.0, 1.0, 0.0));
  if (dot(east, east) < 1.0e-8) {
    east = cross(up, vec3f(1.0, 0.0, 0.0));
  }
  east = normalize(east);
  let north = cross(up, east);
  let azimuth = atan2(dot(rd, north), dot(rd, east));
  let U = fract(azimuth / (2.0 * 3.141592653589793) + 0.5);
  let horizon = skyViewLutHorizonTheta();
  let theta = acos(clamp(dot(rd, up), -1.0, 1.0));
  let range = select(horizon, 3.141592653589793 - horizon, theta > horizon);
  let V = clamp(0.5 + sign(theta - horizon) * 0.5 * sqrt(abs(theta - horizon) / max(range, 1.0e-8)), 0.0, 1.0);
  return vec2f(U, V);
}
fn skyViewLutDirection(uv: vec2f) -> vec3f {
  let up = normalize(uCamPos() - uBodyCenter());
  var east = cross(up, vec3f(0.0, 1.0, 0.0));
  if (dot(east, east) < 1.0e-8) {
    east = cross(up, vec3f(1.0, 0.0, 0.0));
  }
  east = normalize(east);
  let north = cross(up, east);
  let azi = (uv.x - 0.5) * (2.0 * 3.141592653589793);
  let horizon = skyViewLutHorizonTheta();
  let range = select(horizon, 3.141592653589793 - horizon, uv.y > 0.5);
  let theta = horizon + sign(uv.y - 0.5) * pow(2.0 * abs(uv.y - 0.5), 2.0) * range;
  return up * cos(theta) + (east * cos(azi) + north * sin(azi)) * sin(theta);
}
`;
  }

  function createSkyViewLutProducerWGSL(base) {
    if (typeof base !== 'string' || !base) throw TypeError('Unstaged scene source required');
    if (SKY_FRAME_MARK.test(base)) throw Error('Sky view LUT producer rejects skyFrame base');
    if (/@group\s*\(\s*2\s*\)/.test(base) || NAME_COLLISION.test(base)) {
      throw Error('Sky view LUT producer binding/name collision');
    }
    const source = base + createSkyViewLutMappingWGSL() + `
@group(2) @binding(0) var skyViewLutOutput: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn skyViewLutMain(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(skyViewLutOutput);
  if (gid.x >= dims.x || gid.y >= dims.y) { return; }
  let uv = vec2f((f32(gid.x) + 0.5) / f32(dims.x), f32(gid.y) / max(f32(dims.y) - 1.0, 1.0));
  let rd = skyViewLutDirection(uv);
  let atmosphere = integrateAtmosphere(rd, -1.0);
  textureStore(skyViewLutOutput, vec2i(gid.xy), atmosphere);
}
`;
    return window.EngineWgslModuleSelector.selectStageModuleSource(source, 'skyViewLutMain');
  }

  function createSkyViewLutConsumerWGSL(skySource) {
    if (typeof skySource !== 'string' || !skySource) throw TypeError('Sky source required');
    if (NAME_COLLISION.test(skySource) || /@group\s*\(\s*0\s*\)\s*@binding\s*\(\s*2[01]\s*\)/.test(skySource)) {
      throw Error('Sky view LUT consumer binding/name collision');
    }
    const cached = replaceExactlyOnce(replaceExactlyOnce(skySource,
      RESOLVED_ANCHOR, ATMOSPHERE_SAMPLE), ATMOSPHERE_ANCHOR, ATMOSPHERE_SAMPLE);
    return `
@group(0) @binding(20) var skyViewLutTexture: texture_2d<f32>;
@group(0) @binding(21) var skyViewLutSampler: sampler;
fn sampleSkyViewLut(rd: vec3f) -> vec4f {
  let uv = skyViewLutUv(rd);
  let dims = vec2f(textureDimensions(skyViewLutTexture));
  // Include both poles in the grid; map their values to texel centres.
  let sampleUv = vec2f(uv.x, (uv.y * (dims.y - 1.0) + 0.5) / dims.y);
  return textureSampleLevel(skyViewLutTexture, skyViewLutSampler, sampleUv, 0.0);
}
` + createSkyViewLutMappingWGSL() + cached;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createSkyViewLutMappingWGSL, createSkyViewLutProducerWGSL, createSkyViewLutConsumerWGSL,
  });
})();
