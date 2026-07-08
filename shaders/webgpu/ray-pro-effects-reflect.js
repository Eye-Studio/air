(function () {
  function createRayProEffectsReflectWGSL() {
    return `
fn reflectionMixFactor(hit: Hit, rd: vec3f) -> f32 {
  let cosTheta = clamp(dot(-rd, hit.normal), 0.0, 1.0);
  if (u.flags1.x > 0.5) {
    let f0 = mix(0.04, 1.0, clamp(hit.reflectivity, 0.0, 1.0));
    return f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  }
  return clamp(hit.reflectivity, 0.0, 1.0);
}

fn applySpecularReflection(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> vec3f {
  if (hit.reflectivity < 0.01 || u.flags0.w < 0.5) {
    return baseColor;
  }
  if (u.flags1.y > 0.5 && hit.roughness > 0.02 && hit.roughness < 0.5) {
    return baseColor;
  }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit.t);
  if (reflectionFade < 0.001) {
    return baseColor;
  }
  let reflDir = reflect(rd, hit.normal);
  let reflOrigin = camPos + rd * hit.t + hit.normal * 0.01;
  let h2 = traceScene(reflOrigin, reflDir);
  let reflColor = reflectionHitColor(reflOrigin, reflDir, h2, u.flags1.z, 0.0);
  let mixFactor = reflectionMixFactor(hit, rd);
  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);
}

fn applyGlossyReflection(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> vec3f {
  if (hit.reflectivity < 0.01 || u.flags0.w < 0.5) {
    return baseColor;
  }
  if (u.flags1.y < 0.5 || hit.roughness < 0.02 || hit.roughness >= 0.5) {
    return baseColor;
  }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit.t);
  if (reflectionFade < 0.001) {
    return baseColor;
  }
  let reflDir = reflect(rd, hit.normal);
  let reflOrigin = camPos + rd * hit.t + hit.normal * 0.01;
  let reflColor = blurredReflection(reflOrigin, reflDir, hit, uv);
  let mixFactor = reflectionMixFactor(hit, rd);
  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);
}

fn applyProEffectsReflect(camPos: vec3f, rd: vec3f, uv: vec2f, hit1: Hit, baseColor: vec3f) -> vec3f {
  var color = baseColor;
  if (hit1.t < 0.0) {
    return color;
  }
  if (hit1.isRing > 0.5) {
    return color;
  }
  if (uRenderSolverMode() > 0.5 && hit1.t < 80.0 && lineLightCount() < 1) {
    color = color + pathIndirect(camPos, rd, hit1, uv);
  }
  color = applyGlossyReflection(camPos, rd, uv, hit1, applySpecularReflection(camPos, rd, uv, hit1, color));
  return color;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, {
    createRayProEffectsReflectWGSL,
  });
})();
