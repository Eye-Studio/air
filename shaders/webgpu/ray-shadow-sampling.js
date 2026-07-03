(function () {
  function createRayShadowSamplingWGSL() {
    return `
fn diskSample(index: i32) -> vec2f {
  if (index == 0) { return vec2f(-0.326, -0.406); }
  if (index == 1) { return vec2f(-0.840, -0.074); }
  if (index == 2) { return vec2f(-0.696, 0.457); }
  if (index == 3) { return vec2f(-0.203, 0.621); }
  if (index == 4) { return vec2f(0.962, -0.195); }
  if (index == 5) { return vec2f(0.473, -0.480); }
  if (index == 6) { return vec2f(0.519, 0.767); }
  if (index == 7) { return vec2f(0.185, -0.893); }
  if (index == 8) { return vec2f(0.507, 0.064); }
  if (index == 9) { return vec2f(0.896, 0.412); }
  if (index == 10) { return vec2f(-0.322, -0.933); }
  return vec2f(-0.792, -0.598);
}

fn diskBasis(dir: vec3f) -> mat3x3f {
  let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(dir.y) > 0.92);
  let right = normalize(cross(helper, dir));
  let up = normalize(cross(dir, right));
  return mat3x3f(right, up, dir);
}

fn directionalSphereBlock(pos: vec3f, lightDir: vec3f, center: vec3f, radius: f32) -> bool {
  let toSphere = center - pos;
  let along = dot(toSphere, lightDir);
  if (along <= 0.0) { return false; }
  let perp2 = max(dot(toSphere, toSphere) - along * along, 0.0);
  let r = radius + 0.01;
  return perp2 <= r * r;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayShadowSamplingWGSL });
})();
