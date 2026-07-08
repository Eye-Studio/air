(function () {
  function createRayProEffectsWGSL() {
    return `
fn applyProEffects(camPos: vec3f, rd: vec3f, uv: vec2f, hit1: Hit, baseColor: vec3f) -> vec3f {
  var color = baseColor;
  var atmosphereDist = hit1.t;
  if (hit1.t < 0.0) {
    return color;
  }
  if (hit1.isRing > 0.5) {
    let glass = composeGlassColor(camPos, rd, hit1);
    color = glass.rgb;
    atmosphereDist = glass.a;
  } else {
    if (uRenderSolverMode() > 0.5 && hit1.t < 80.0 && lineLightCount() < 1) {
      color = color + pathIndirect(camPos, rd, hit1, uv);
    }
    if (hit1.reflectivity > 0.01 && u.flags0.w > 0.5) {
      let maxDist = max(u.params0.x, 0.001);
      let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit1.t);
      if (reflectionFade > 0.001) {
        let reflDir = reflect(rd, hit1.normal);
        let reflOrigin = camPos + rd * hit1.t + hit1.normal * 0.01;
        var reflColor: vec3f;
        if (u.flags1.y > 0.5 && hit1.roughness > 0.02 && hit1.roughness < 0.5) {
          reflColor = blurredReflection(reflOrigin, reflDir, hit1, uv);
        } else {
          let h2 = traceScene(reflOrigin, reflDir);
          reflColor = reflectionHitColor(reflOrigin, reflDir, h2, u.flags1.z, 0.0);
        }
        let cosTheta = clamp(dot(-rd, hit1.normal), 0.0, 1.0);
        var mixFactor: f32;
        if (u.flags1.x > 0.5) {
          let f0 = mix(0.04, 1.0, clamp(hit1.reflectivity, 0.0, 1.0));
          mixFactor = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
        } else {
          mixFactor = clamp(hit1.reflectivity, 0.0, 1.0);
        }
        color = mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);
      }
    }
  }
  if (hit1.t > 0.0 && u.atmosphereParams.z > 0.5 && hit1.isRing < 0.5) {
    let atmosphereLayer = atmosphereVolumeToSurface(rd, atmosphereDist);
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
    createRayProEffectsWGSL,
  });
})();
