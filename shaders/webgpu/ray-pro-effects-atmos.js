(function () {
  function createRayProEffectsAtmosWGSL() {
    return `
fn applyProEffectsAtmos(rd: vec3f, hit1: Hit, baseColor: vec3f, atmosphereDist: f32, primarySegmentResolved: bool) -> vec3f {
  var color = baseColor;
  if (hit1.t > 0.0 && u.atmosphereParams.z > 0.5 && hit1.isRing < 0.5) {
    var atmosphereLayer: vec4f;
    if (primarySegmentResolved) {
      // The primary G-buffer already records the closest surface from uCamPos.
      atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);
    } else {
      atmosphereLayer = atmosphereVolumeToSurface(rd, atmosphereDist);
    }
    color = color * (1.0 - atmosphereLayer.a) + atmosphereLayer.rgb;
    if (atmosphereDist > 900.0) {
      let cloudLayer = integrateClouds(rd, atmosphereDist);
      color = color * (1.0 - cloudLayer.a) + cloudLayer.rgb;
    }
  }
  let lum = dot(color, vec3f(0.299, 0.587, 0.114));
  var glow = max(lum - 1.0, 0.0) * u.params0.z;
  if (hit1.t > 0.0 && hit1.emission > 0.001) {
    let edge = pow(clamp(1.0 - abs(dot(hit1.normal, -rd)), 0.0, 1.0), 2.2);
    color = color + hit1.color * edge * u.params0.z * min(hit1.emission, 5.0) * 0.32;
  }
  color = color + u.lightColor.xyz * glow;
  return color;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayProEffectsAtmosWGSL,
  });
})();
