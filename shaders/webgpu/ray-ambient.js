(function () {
  function createRayAmbientWGSL() {
    return `
fn sunAtmosphereColor(pos: vec3f) -> vec3f {
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let od = opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight);
  if (od < 0.0) {
    return vec3f(0.0);
  }
  let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
  let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
  return exp(-(betaR + betaM * 0.35) * od);
}

fn skyVisibility(pos: vec3f, normal: vec3f) -> f32 {
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - pos;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist <= radius * 1.05) { continue; }
    let dir = toSphere / dist;
    let above = max(dot(dir, normal), 0.0);
    let facing = max(dot(normal, dir), 0.0);
    let solid = clamp((radius * radius) / max(dist * dist, 0.0001), 0.0, 1.0);
    visibility = visibility - solid * above * (0.35 + 0.65 * facing) * 1.8;
  }
  return clamp(visibility, 0.18, 1.0);
}

fn softSunDiffuse(ndotl: f32) -> f32 {
  return max(ndotl, 0.0);
}

fn skyDiffuseLight(pos: vec3f, normal: vec3f) -> vec3f {
  if (u.atmosphereParams.z < 0.5) {
    return vec3f(0.0);
  }
  let basis = diskBasis(normal);
  let t = basis[0];
  let b = basis[1];
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var i = 0; i < 5; i = i + 1) {
    var disk: vec2f;
    if (i == 0) {
      disk = vec2f(0.0, 0.0);
    } else if (i == 1) {
      disk = vec2f(0.72, 0.0);
    } else if (i == 2) {
      disk = vec2f(-0.72, 0.0);
    } else if (i == 3) {
      disk = vec2f(0.0, 0.72);
    } else {
      disk = vec2f(0.0, -0.72);
    }
    let dir = normalize(normal + t * disk.x + b * disk.y);
    let w = max(dot(normal, dir), 0.0);
    if (w > 0.001) {
      let ro = pos + normal * 0.045 + dir * 0.01;
      let h = traceScene(ro, dir);
      if (h.t < 0.0) {
        sum = sum + getDiffuseSkyColor(dir) * w;
        weight = weight + w;
      }
    }
  }
  if (weight <= 0.001) {
    return vec3f(0.0);
  }
  let openSky = skyVisibility(pos + normal * 0.04, normal);
  return sum / weight * openSky * 0.42;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayAmbientWGSL });
})();
