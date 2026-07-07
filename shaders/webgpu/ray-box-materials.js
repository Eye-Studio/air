(function () {
  function createRayBoxMaterialsWGSL() {
    return `
const LAB_MAT_FLOOR = 1.0;
const LAB_MAT_WALL = 2.0;
const LAB_MAT_CEILING = 3.0;
const LAB_MAT_MIRROR = 4.0;
const LAB_FLOOR_TILE = 1.2;
const LAB_WALL_TILE = 0.55;
const LAB_CEILING_TILE = 0.35;

fn boxSurfaceUV(pos: vec3f, center: vec3f, ax: vec3f, ay: vec3f, az: vec3f, half: vec3f, normal: vec3f) -> vec2f {
  let p = vec3f(dot(pos - center, ax), dot(pos - center, ay), dot(pos - center, az));
  let nLocal = vec3f(dot(normal, ax), dot(normal, ay), dot(normal, az));
  var uv: vec2f;
  if (abs(nLocal.y) >= max(abs(nLocal.x), abs(nLocal.z))) {
    uv = vec2f(p.x / max(half.x, 0.001), p.z / max(half.z, 0.001));
  } else if (abs(nLocal.x) >= abs(nLocal.z)) {
    uv = vec2f(p.z / max(half.z, 0.001), p.y / max(half.y, 0.001));
  } else {
    uv = vec2f(p.x / max(half.x, 0.001), p.y / max(half.y, 0.001));
  }
  return uv * 0.5 + 0.5;
}

fn sampleLabMaterial(uv: vec2f, pos: vec3f, matType: f32, fallback: vec3f) -> vec3f {
  if (uUseLabMaterials() < 0.5) { return fallback; }
  if (matType < 1.5) {
    let worldPos = pos + uRenderOrigin();
    let tuv = fract(vec2f(worldPos.x, worldPos.z) * LAB_FLOOR_TILE);
    let wood = pow(textureSampleLevel(labFloorTexture, groundSampler, tuv, 0.0).rgb, vec3f(1.05));
    return wood * vec3f(0.92, 0.90, 0.86);
  }
  if (matType < 2.5) {
    let tuv = fract(uv * LAB_WALL_TILE);
    let plaster = pow(textureSampleLevel(labWallTexture, groundSampler, tuv, 0.0).rgb, vec3f(1.02));
    return plaster * vec3f(0.78, 0.84, 0.92);
  }
  if (matType < 3.5) {
    let tuv = fract(uv * LAB_CEILING_TILE);
    let tex = textureSampleLevel(labCeilingTexture, groundSampler, tuv, 0.0).rgb;
    let base = mix(vec3f(0.985, 0.985, 0.99), tex, 0.18);
    let grain = hash(tuv * 180.0) * 0.012;
    return base - grain;
  }
  if (matType < 4.5) {
    return mix(fallback, vec3f(0.90, 0.94, 0.98), 0.42);
  }
  return fallback;
}

fn applyLabBoxMaterial(hit: ptr<function, Hit>, pos: vec3f, b: BoxPrim) {
  let matType = b.matTypePad.x;
  if (matType < 0.5) { return; }
  let c = b.centerHalfX.xyz;
  let ax = normalize(b.axisXHalfY.xyz);
  let ay = normalize(b.axisYHalfZ.xyz);
  let az = normalize(b.axisZReflectivity.xyz);
  let h = vec3f(b.centerHalfX.w, b.axisXHalfY.w, b.axisYHalfZ.w);
  (*hit).uv = boxSurfaceUV(pos, c, ax, ay, az, h, (*hit).normal);
  (*hit).color = sampleLabMaterial((*hit).uv, pos, matType, (*hit).color);
  if (matType > 3.5) {
    (*hit).roughness = min((*hit).roughness, 0.04);
  } else if (matType > 2.5) {
    (*hit).roughness = max((*hit).roughness, 0.88);
    (*hit).reflectivity = 0.0;
  } else if (matType > 1.5) {
    (*hit).roughness = max((*hit).roughness, 0.90);
    (*hit).reflectivity = 0.0;
  } else {
    (*hit).roughness = max((*hit).roughness, 0.88);
    (*hit).reflectivity = min((*hit).reflectivity, 0.035);
  }
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayBoxMaterialsWGSL });
})();
