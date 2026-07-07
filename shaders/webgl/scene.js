(function () {
  function createSceneGLSL() {
    return `
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec3 sampleGroundTexture(vec3 normal) {
    float u = atan(normal.z, normal.x) / 6.2831853 + 0.5;
    float v = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
    vec3 groundColor = texture2D(uGroundTexture, vec2(u, v)).rgb;
    groundColor = pow(groundColor, vec3(1.04));
    if (uTerrainTile.x > 0.5) {
      float lon = atan(normal.z, normal.x) * 180.0 / 3.14159265;
      float lat = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159265;
      float inside = step(uTerrainTile.y, lon) * step(lon, uTerrainTile.z) *
        step(uTerrainTile.w, lat) * step(lat, uTerrainTile.x);
      if (inside > 0.5) {
        vec2 tuv = vec2(
          (lon - uTerrainTile.y) / max(0.0001, uTerrainTile.z - uTerrainTile.y),
          (uTerrainTile.x - lat) / max(0.0001, uTerrainTile.x - uTerrainTile.w)
        );
        vec3 normalTile = texture2D(uTerrainTexture, clamp(tuv, 0.0, 1.0)).rgb;
        vec3 tileNormal = normalize(normalTile * 2.0 - 1.0);
        float hill = clamp(tileNormal.z * 0.55 + tileNormal.y * 0.30 + 0.35, 0.0, 1.0);
        vec3 reliefCol = mix(vec3(0.17, 0.20, 0.18), vec3(0.75, 0.72, 0.61), hill);
        groundColor = mix(groundColor, reliefCol, 0.72);
      }
    }
    return groundColor;
  }

  vec3 sampleNightTexture(vec3 normal) {
    float u = atan(normal.z, normal.x) / 6.2831853 + 0.5;
    float v = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
    vec3 lights = texture2D(uNightTexture, vec2(u, v)).rgb;
    return pow(max(lights, vec3(0.0)), vec3(1.55));
  }

  int imax(int a, int b) {
    return a > b ? a : b;
  }

  void diskBasis(vec3 dir, out vec3 right, out vec3 up) {
    vec3 helper = abs(dir.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    right = normalize(cross(helper, dir));
    up = normalize(cross(dir, right));
  }

  float intersectBoxData(vec3 ro, vec3 rd, vec3 c, vec3 axIn, vec3 ayIn, vec3 azIn, vec3 h, out vec3 normal) {
    vec3 ax = normalize(axIn);
    vec3 ay = normalize(ayIn);
    vec3 az = normalize(azIn);
    vec3 p = ro - c;
    vec3 lo = vec3(dot(p, ax), dot(p, ay), dot(p, az));
    vec3 ld = vec3(dot(rd, ax), dot(rd, ay), dot(rd, az));
    float tMin = -1.0e20;
    float tMax = 1.0e20;
    vec3 nLocal = vec3(0.0);
    for (int axis = 0; axis < 3; axis++) {
      float o = axis == 0 ? lo.x : (axis == 1 ? lo.y : lo.z);
      float d = axis == 0 ? ld.x : (axis == 1 ? ld.y : ld.z);
      float he = axis == 0 ? h.x : (axis == 1 ? h.y : h.z);
      if (abs(d) < 1.0e-5) {
        if (abs(o) > he) return -1.0;
      } else {
        float t1 = (-he - o) / d;
        float t2 = ( he - o) / d;
        float signN = -1.0;
        if (t1 > t2) {
          float tmp = t1; t1 = t2; t2 = tmp;
          signN = 1.0;
        }
        if (t1 > tMin) {
          tMin = t1;
          nLocal = axis == 0 ? vec3(signN, 0.0, 0.0) : (axis == 1 ? vec3(0.0, signN, 0.0) : vec3(0.0, 0.0, signN));
        }
        tMax = min(tMax, t2);
        if (tMin > tMax) return -1.0;
      }
    }
    float t = tMin > 0.001 ? tMin : tMax;
    if (t <= 0.001) return -1.0;
    normal = normalize(ax * nLocal.x + ay * nLocal.y + az * nLocal.z);
    return t;
  }

  Hit traceSceneEx(vec3 ro, vec3 rd, float skipRing) {
    Hit hit;
    hit.t = -1.0;
    hit.normal = vec3(0.0);
    hit.color = vec3(0.0);
    hit.reflectivity = 0.0;
    hit.roughness = 0.0;
    hit.emission = 0.0;
    hit.isGravityBody = 0.0;
    hit.isRing = 0.0;

    for (int i = 0; i < MAX_SPHERES; i++) {
      if (i >= uSphereCount) break;

      vec3 center = uSphereCenter[i];
      float radius = uSphereRadius[i];

      float tSphere = intersectSphere(ro, rd, center, radius);
      if (tSphere > 0.0 && (hit.t < 0.0 || tSphere < hit.t)) {
        hit.t = tSphere;

        vec3 pos   = ro + rd * tSphere;
        vec3 local = pos - center;
        vec3 nor   = normalize(local);

        vec3 baseCol = uSphereColor[i];

        float refl  = uSphereReflectivity[i];
        float rough = uSphereRoughness[i];

        hit.normal      = nor;
        hit.color       = baseCol;
        hit.reflectivity = refl;
        hit.roughness    = rough;
        hit.emission     = uSphereEmission[i];
        hit.isGravityBody      = 0.0;
        hit.isRing = 0.0;
        if (hit.emission > 0.001) {
          hit.color = vec3(1.0, 0.64, 0.32);
        }
      }
    }

    for (int i = 0; i < MAX_BOXES; i++) {
      if (i >= uBoxCount) break;
      vec3 boxNormal = vec3(0.0);
      float tBox = intersectBoxData(ro, rd, uBoxCenter[i], uBoxAxisX[i], uBoxAxisY[i], uBoxAxisZ[i], uBoxHalfSize[i], boxNormal);
      if (tBox > 0.0 && (hit.t < 0.0 || tBox < hit.t)) {
        hit.t = tBox;
        hit.normal = boxNormal;
        hit.color = uBoxColor[i];
        hit.reflectivity = uBoxMaterial[i].x < 0.0 ? 0.0 : uBoxMaterial[i].x;
        hit.roughness = uBoxMaterial[i].y;
        hit.emission = uBoxMaterial[i].x < 0.0 ? -uBoxMaterial[i].x : 0.0;
        hit.isGravityBody = 0.0;
        hit.isRing = 0.0;
        hit.uv = vec2(0.0);
        applyLabBoxMaterial(hit, ro + rd * tBox, i);
      }
    }

    for (int i = 0; i < MAX_LINE_LIGHTS; i++) {
      if (i >= uLineLightCount) break;
      Hit lineHit;
      if (uLineLightDrawGeometry > 0.5 && traceLineLight(ro, rd, i, lineHit) && (hit.t < 0.0 || lineHit.t < hit.t)) {
        hit = lineHit;
      }
    }

    if (skipRing < 0.5 && uGravityBodyRadius > 0.5) {
      float tRing = intersectOrbitalTube(ro, rd);
      if (tRing > 0.0 && (hit.t < 0.0 || tRing < hit.t)) {
        hit.t = tRing;
        hit.normal = orbitalTubeNormalAt(ro + rd * tRing, rd);
        hit.color = vec3(0.92, 0.96, 1.0);
        hit.reflectivity = 0.5;
        hit.roughness = 0.03;
        hit.emission = 0.0;
        hit.isGravityBody = 0.0;
        hit.isRing = 1.0;
      }
    }

    float tBody = intersectGravityBody(ro, rd);
    if (tBody > 0.0 && uGravityBodyRadius > 1.0) {
      vec3 pos = ro + rd * tBody;
      if (hit.t < 0.0 || tBody < hit.t) {
        vec3 bodyN = normalize(pos - uBodyCenter);
        hit.t = tBody;
        hit.normal = bodyN;

        float scale = 0.22;
        float lon = atan(bodyN.z, bodyN.x) * uGravityBodyRadius * scale;
        float lat = asin(clamp(bodyN.y, -1.0, 1.0)) * uGravityBodyRadius * scale;
        float cx = floor(lon);
        float cz = floor(lat);
        float checker = mod(cx + cz, 2.0);
        if (checker < 0.0) checker += 2.0;
        checker = step(1.0, checker);

        float darkAlbedo = 0.12;
        float lightAlbedo = 0.86;
        float mean = 0.5 * (darkAlbedo + lightAlbedo);
        float sign = checker * 2.0 - 1.0;
        float dist = length(pos - ro);
        float fadeStart = 7.0;
        float fadeEnd   = 120.0;
        float fade = clamp((dist - fadeStart) / (fadeEnd - fadeStart), 0.0, 1.0);
        float distContrast = mix(1.0, 0.45, fade);
        float fovFootprint = tBody * scale * tan(radians(uFov) * 0.5) * 2.0 / max(uResolution.y, 1.0);
        float mipContrast = 1.0 - smoothstep(0.25, 0.95, fovFootprint);
        float contrast = distContrast * mix(1.0, mipContrast, uProceduralMipFiltering);
        float amp = 0.5 * (lightAlbedo - darkAlbedo) * contrast;
        float filtered = mean + sign * amp;
        vec3 groundTex = sampleGroundTexture(bodyN);

        hit.color = mix(vec3(filtered), groundTex * 0.68, uUseGroundTexture);
        hit.reflectivity = 0.0;
        hit.roughness   = 0.82;
        hit.emission = 0.0;
        hit.isGravityBody = 1.0;
        hit.isRing = 0.0;
      }
    }

    return hit;
  }

  Hit traceScene(vec3 ro, vec3 rd) {
    return traceSceneEx(ro, rd, 0.0);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createSceneGLSL });
})();
