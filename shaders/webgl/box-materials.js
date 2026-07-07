(function () {
  function createBoxMaterialsGLSL() {
    return `
  const float LAB_MAT_FLOOR = 1.0;
  const float LAB_MAT_WALL = 2.0;
  const float LAB_MAT_CEILING = 3.0;
  const float LAB_MAT_MIRROR = 4.0;
  const float LAB_FLOOR_TILE = 1.2;
  const float LAB_WALL_TILE = 0.55;
  const float LAB_CEILING_TILE = 0.35;

  float labHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec2 boxSurfaceUV(vec3 pos, vec3 center, vec3 ax, vec3 ay, vec3 az, vec3 half, vec3 normal) {
    vec3 p = vec3(dot(pos - center, ax), dot(pos - center, ay), dot(pos - center, az));
    vec3 nLocal = vec3(dot(normal, ax), dot(normal, ay), dot(normal, az));
    vec2 uv;
    if (abs(nLocal.y) >= max(abs(nLocal.x), abs(nLocal.z))) {
      uv = vec2(p.x / max(half.x, 0.001), p.z / max(half.z, 0.001));
    } else if (abs(nLocal.x) >= abs(nLocal.z)) {
      uv = vec2(p.z / max(half.z, 0.001), p.y / max(half.y, 0.001));
    } else {
      uv = vec2(p.x / max(half.x, 0.001), p.y / max(half.y, 0.001));
    }
    return uv * 0.5 + 0.5;
  }

  vec3 sampleLabMaterial(vec2 uv, vec3 pos, float matType, vec3 fallback) {
    if (uUseLabMaterials < 0.5) return fallback;
    if (matType < 1.5) {
      vec3 worldPos = pos + uRenderOrigin;
      vec2 tuv = fract(vec2(worldPos.x, worldPos.z) * LAB_FLOOR_TILE);
      vec3 wood = texture2D(uLabFloorTexture, tuv).rgb;
      return pow(wood, vec3(1.05)) * vec3(0.92, 0.90, 0.86);
    }
    if (matType < 2.5) {
      vec2 tuv = fract(uv * LAB_WALL_TILE);
      vec3 plaster = texture2D(uLabWallTexture, tuv).rgb;
      return pow(plaster, vec3(1.02)) * vec3(0.78, 0.84, 0.92);
    }
    if (matType < 3.5) {
      vec2 tuv = fract(uv * LAB_CEILING_TILE);
      vec3 base = mix(vec3(0.985, 0.985, 0.99), texture2D(uLabCeilingTexture, tuv).rgb, 0.18);
      float grain = labHash(tuv * 180.0) * 0.012;
      return base - grain;
    }
    if (matType < 4.5) {
      return mix(fallback, vec3(0.90, 0.94, 0.98), 0.42);
    }
    return fallback;
  }

  void applyLabBoxMaterial(inout Hit hit, vec3 pos, int boxIndex) {
    float matType = uBoxMaterial[boxIndex].z;
    if (matType < 0.5) return;
    hit.uv = boxSurfaceUV(
      pos,
      uBoxCenter[boxIndex],
      uBoxAxisX[boxIndex],
      uBoxAxisY[boxIndex],
      uBoxAxisZ[boxIndex],
      uBoxHalfSize[boxIndex],
      hit.normal
    );
    hit.color = sampleLabMaterial(hit.uv, pos, matType, hit.color);
    if (matType > 3.5) {
      hit.roughness = min(hit.roughness, 0.04);
    } else if (matType > 2.5) {
      hit.roughness = max(hit.roughness, 0.88);
      hit.reflectivity = 0.0;
    } else if (matType > 1.5) {
      hit.roughness = max(hit.roughness, 0.90);
      hit.reflectivity = 0.0;
    } else {
      hit.roughness = max(hit.roughness, 0.88);
      hit.reflectivity = min(hit.reflectivity, 0.035);
    }
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createBoxMaterialsGLSL });
})();
