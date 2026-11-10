(function () {
  function createRayStarsWGSL({ stellarRadiometry = false } = {}) {
    if (typeof stellarRadiometry !== 'boolean') throw TypeError('Stellar radiometry must be boolean');
    let source = `
fn starHash(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453123);
}

fn rotateY(v: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

fn getStarField(rd: vec3f) -> vec3f {
  let lon = atan2(rd.z, rd.x);
  let lat = asin(clamp(rd.y, -1.0, 1.0));
  let uv = vec2f(lon * 54.0, lat * 108.0);
  let baseCell = floor(uv);
  let f = fract(uv);
  var stars = vec3f(0.0);
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let cell = baseCell + vec2f(f32(x), f32(y));
      let rnd = starHash(vec3f(cell, 3.1));
      let p = vec2f(
        starHash(vec3f(cell, 11.3)),
        starHash(vec3f(cell, 27.7))
      );
      let d = vec2f(f32(x), f32(y)) + p - f;
      let small = step(0.976, rnd) * smoothstep(0.105, 0.0, length(d));
      let big = step(0.996, rnd) * smoothstep(0.205, 0.0, length(d));
      let tint = mix(vec3f(0.75, 0.86, 1.0), vec3f(1.0, 0.78, 0.42), starHash(vec3f(cell, 9.7)));
      stars = stars + tint * (small * 0.72 + big * 1.95);
    }
  }
  return stars;
}

fn sunVisibilityFromCamera(sunDir: vec3f) -> f32 {
  let toBodyCenter = uBodyCenter() - uCamPos();
  let distToBodyCenter = length(toBodyCenter);
  if (distToBodyCenter <= uGravityBodyRadius() * 0.25) {
    return 1.0;
  }
  let bodyDir = toBodyCenter / distToBodyCenter;
  let bodyAngularRadius = asin(clamp(uGravityBodyRadius() / distToBodyCenter, 0.0, 0.9999));
  let sunBodyAngle = acos(clamp(dot(sunDir, bodyDir), -1.0, 1.0));
  let softSunRadius = max(u.atmosphereParams.y * 1.35, 0.001);
  return smoothstep(bodyAngularRadius - softSunRadius, bodyAngularRadius + softSunRadius, sunBodyAngle);
}

fn sunVisibilityFromScene(sunDir: vec3f) -> f32 {
  var visibility = 1.0;
  for (var i = 0; i < boxCount(); i = i + 1) {
    if (intersectBoxDistance(uCamPos(), sunDir, boxes[i]) > 0.0) {
      return 0.0;
    }
  }
  let sunRadius = max(u.atmosphereParams.y, 0.0005);
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - uCamPos();
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist <= radius * 1.02) {
      continue;
    }
    let sphereDir = toSphere / dist;
    let facing = dot(sphereDir, sunDir);
    if (facing <= 0.0) {
      continue;
    }
    let sphereRadius = asin(clamp(radius / dist, 0.0, 0.999));
    let separation = acos(clamp(facing, -1.0, 1.0));
    let clear = smoothstep(sphereRadius - sunRadius, sphereRadius + sunRadius, separation);
    visibility = visibility * clear;
  }
  return visibility;
}

fn sunInCameraFrame(sunDir: vec3f) -> f32 {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let sunForward = dot(sunDir, forward);
  if (sunForward <= 0.0) {
    return 0.0;
  }
  let fovScale = tan(radians(uFov()) * 0.5);
  let sunUv = vec2f(dot(sunDir, right), dot(sunDir, up)) / max(sunForward * fovScale, 0.001);
  let aspectHalf = 0.5 * uResolution().x / max(uResolution().y, 1.0);
  let diskPad = max(u.atmosphereParams.y / max(fovScale, 0.001), 0.002);
  let insideX = 1.0 - smoothstep(aspectHalf + diskPad, aspectHalf + diskPad * 3.0, abs(sunUv.x));
  let insideY = 1.0 - smoothstep(0.5 + diskPad, 0.5 + diskPad * 3.0, abs(sunUv.y));
  return insideX * insideY;
}
`;
    if (stellarRadiometry) {
      // IAU2015 B2/B3 bolometric zero point relative to nominal solar irradiance.
      // Integral of the authored smooth radial kernel is .3*pi*r^2 in UV.
      const radiometry = `
const STAR_REFERENCE_SOLID_ANGLE: f32 = 0.3 * 3.141592653589793
  * (0.72 * 0.105 * 0.105 + 1.95 * 0.205 * 0.205) / (54.0 * 108.0);
const STAR_ZERO_POINT_IRRADIANCE: f32 = (36.0 * SOLAR_IRRADIANCE_PER_UNIT) * (2.518021002e-8 / 1361.0);
const STAR_RADIANCE_SCALE: f32 = STAR_ZERO_POINT_IRRADIANCE / STAR_REFERENCE_SOLID_ANGLE;
`;
      source = radiometry + source.replace('return stars;', 'return stars * STAR_RADIANCE_SCALE;')
        .replace('smoothstep(0.105, 0.0, length(d))', '(1.0 - smoothstep(0.0, 0.105, length(d)))')
        .replace('smoothstep(0.205, 0.0, length(d))', '(1.0 - smoothstep(0.0, 0.205, length(d)))');
    }
    return source;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayStarsWGSL });
})();
