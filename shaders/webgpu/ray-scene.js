(function () {
  function createRaySceneWGSL(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)
        || Object.keys(options).some(key => key !== 'orbitalGeometry')
        || options.orbitalGeometry !== undefined && typeof options.orbitalGeometry !== 'boolean') {
      throw TypeError('Ray scene orbitalGeometry must be boolean');
    }
    const source = `
const OVERVIEW_PARENT_GRAZING_INCIDENCE_MIN: f32 = 0.04;
const OVERVIEW_PARENT_GRAZING_FOOTPRINT_SCALE_MAX: f32 = 64.0;
const BMNG_PRIMARY_PHYSICAL_SCALE: f32 = 10.0;

fn bmngPrimaryPhysicalLayer() -> u32 {
  return u32(clamp(round(u.bmngTerrainBlend.x / BMNG_PRIMARY_PHYSICAL_SCALE), 0.0, 1.0));
}

fn bmngCrossLevelBlendWeight() -> f32 {
  return clamp(
    u.bmngTerrainBlend.x - f32(bmngPrimaryPhysicalLayer()) * BMNG_PRIMARY_PHYSICAL_SCALE,
    0.0,
    1.0);
}

fn bmngTerrainPrimaryLayer() -> u32 {
  return bmngPrimaryPhysicalLayer();
}

fn bmngTerrainSecondaryLayer() -> u32 {
  return 1u - bmngTerrainPrimaryLayer();
}

fn bmngTerrainSecondaryIntervalReady(bounds: vec4f) -> bool {
  return bounds.x > bounds.w + 0.0001
    && bounds.z > bounds.y + 0.0001;
}

fn overviewParentGroundLod(normal: vec3f, footprint: f32, viewDir: vec3f) -> f32 {
  let groundLevels = textureNumLevels(groundTexture);
  if (groundLevels <= 1u) {
    return 0.0;
  }
  let groundSize = vec2f(textureDimensions(groundTexture, 0));
  let metersPerTexel = uGravityBodyRadius() * 6.2831853 / max(groundSize.x, 1.0);
  let incidence = max(abs(dot(normalize(viewDir), normal)), OVERVIEW_PARENT_GRAZING_INCIDENCE_MIN);
  let grazingFootprint = min(
    footprint / incidence,
    footprint * OVERVIEW_PARENT_GRAZING_FOOTPRINT_SCALE_MAX);
  return clamp(
    log2(max(grazingFootprint / max(metersPerTexel, 0.001), 1.0)),
    0.0,
    f32(groundLevels - 1u));
}

fn bmngTerrainChildSample(bounds: vec4f, layer: u32, normal: vec3f, footprint: f32) -> vec4f {
  let bodyLon = atan2(normal.x, normal.z) * 180.0 / 3.14159265;
  let windowCenter = 0.5 * (bounds.y + bounds.z);
  let lon = bodyLon + 360.0 * round((windowCenter - bodyLon) / 360.0);
  let lat = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159265;
  let inside = step(bounds.y, lon) * step(lon, bounds.z) *
    step(bounds.w, lat) * step(lat, bounds.x);
  if (inside < 0.5) {
    return vec4f(0.0);
  }
  let tuv = vec2f(
    (lon - bounds.y) / max(0.0001, bounds.z - bounds.y),
    (bounds.x - lat) / max(0.0001, bounds.x - bounds.w)
  );
  let tileSize = vec2f(textureDimensions(terrainTexture, 0));
  let pixelUv = clamp(tuv, vec2f(0.5) / tileSize, vec2f(1.0) - vec2f(0.5) / tileSize);
  let metersPerTexel = uGravityBodyRadius() * 3.14159265 / 180.0
    * (bounds.x - bounds.w) / tileSize.y;
  let lod = clamp(log2(max(footprint / max(metersPerTexel, 0.001), 1.0)), 0.0, log2(tileSize.y));
  return textureSampleLevel(terrainTexture, groundSampler, pixelUv, layer, lod);
}

fn sampleGroundTexture(normal: vec3f, footprint: f32, viewDir: vec3f) -> vec3f {
  // Body-fixed Air coordinates: +Z Greenwich, +X 90E, +Y north.
  let uTex = atan2(normal.x, normal.z) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  var parentLod = 0.0;
  if (u.terrainTile.x <= u.terrainTile.w) {
    parentLod = overviewParentGroundLod(normal, footprint, viewDir);
  }
  var groundColor = textureSampleLevel(groundTexture, groundSampler, vec2f(uTex, vTex), parentLod).rgb;
  if (u.terrainTile.x <= u.terrainTile.w) {
    return groundColor;
  }
  let blendWeight = bmngCrossLevelBlendWeight();
  let secondaryBounds = u.bmngTerrainSecondaryBounds;
  let crossLevel = blendWeight > 0.0001
    && bmngTerrainSecondaryIntervalReady(secondaryBounds);
  if (crossLevel) {
    let primaryLayer = bmngTerrainPrimaryLayer();
    let secondaryLayer = bmngTerrainSecondaryLayer();
    let primary = bmngTerrainChildSample(u.terrainTile, primaryLayer, normal, footprint);
    let secondary = bmngTerrainChildSample(
      secondaryBounds, secondaryLayer, normal, footprint);
    if (primary.a < 0.0001 && secondary.a < 0.0001) {
      return groundColor;
    }
    if (primary.a > 0.0001 && secondary.a < 0.0001) {
      let imagery = primary.rgb / max(primary.a, 0.000001);
      return mix(groundColor, imagery, primary.a);
    }
    if (secondary.a > 0.0001 && primary.a < 0.0001) {
      let imagery = secondary.rgb / max(secondary.a, 0.000001);
      return mix(groundColor, imagery, secondary.a);
    }
    let primImagery = primary.rgb / max(primary.a, 0.000001);
    let secImagery = secondary.rgb / max(secondary.a, 0.000001);
    let imagery = mix(primImagery, secImagery, blendWeight);
    let alpha = max(primary.a, secondary.a * blendWeight);
    return mix(groundColor, imagery, alpha);
  }
  let bodyLon = atan2(normal.x, normal.z) * 180.0 / 3.14159265;
  let windowCenter = 0.5 * (u.terrainTile.y + u.terrainTile.z);
  let lon = bodyLon + 360.0 * round((windowCenter - bodyLon) / 360.0);
  let lat = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159265;
  let inside = step(u.terrainTile.y, lon) * step(lon, u.terrainTile.z) *
    step(u.terrainTile.w, lat) * step(lat, u.terrainTile.x);
  if (inside > 0.5) {
    let child = bmngTerrainChildSample(u.terrainTile, bmngTerrainPrimaryLayer(), normal, footprint);
    let imagery = child.rgb / max(child.a, 0.000001);
    let tuv = vec2f(
      (lon - u.terrainTile.y) / max(0.0001, u.terrainTile.z - u.terrainTile.y),
      (u.terrainTile.x - lat) / max(0.0001, u.terrainTile.x - u.terrainTile.w));
    let border = min(min(tuv.x, 1.0 - tuv.x), min(tuv.y, 1.0 - tuv.y));
    groundColor = mix(groundColor, imagery, child.a * smoothstep(0.0, 0.02, border));
  }
  return groundColor;
}

fn sampleNightTexture(normal: vec3f) -> vec3f {
  let uTex = atan2(normal.x, normal.z) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  let lights = textureSampleLevel(nightTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb;
  return pow(max(lights, vec3f(0.0)), vec3f(1.55));
}

fn intersectBox(ro: vec3f, rd: vec3f, b: BoxPrim) -> Hit {
  var hit = makeHit();
  let c = b.centerHalfX.xyz;
  let ax = normalize(b.axisXHalfY.xyz);
  let ay = normalize(b.axisYHalfZ.xyz);
  let az = normalize(b.axisZReflectivity.xyz);
  let h = vec3f(b.centerHalfX.w, b.axisXHalfY.w, b.axisYHalfZ.w);
  let p = ro - c;
  let lo = vec3f(dot(p, ax), dot(p, ay), dot(p, az));
  let ld = vec3f(dot(rd, ax), dot(rd, ay), dot(rd, az));
  var tMin = -1.0e20;
  var tMax = 1.0e20;
  var nLocal = vec3f(0.0);
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(lo.z, lo.y, axis == 1), lo.x, axis == 0);
    let d = select(select(ld.z, ld.y, axis == 1), ld.x, axis == 0);
    let he = select(select(h.z, h.y, axis == 1), h.x, axis == 0);
    if (abs(d) < 1.0e-5) {
      if (abs(o) > he) {
        return hit;
      }
    } else {
      var t1 = (-he - o) / d;
      var t2 = ( he - o) / d;
      var signN = -1.0;
      if (t1 > t2) {
        let tmp = t1;
        t1 = t2;
        t2 = tmp;
        signN = 1.0;
      }
      if (t1 > tMin) {
        tMin = t1;
        nLocal = select(select(vec3f(0.0, 0.0, signN), vec3f(0.0, signN, 0.0), axis == 1), vec3f(signN, 0.0, 0.0), axis == 0);
      }
      tMax = min(tMax, t2);
      if (tMin > tMax) {
        return hit;
      }
    }
  }
  let t = select(tMax, tMin, tMin > 0.001);
  if (t <= 0.001) {
    return hit;
  }
  hit.t = t;
  hit.normal = normalize(ax * nLocal.x + ay * nLocal.y + az * nLocal.z);
  hit.color = b.colorRoughness.xyz;
  let refl = b.axisZReflectivity.w;
  hit.reflectivity = select(refl, 0.0, refl < 0.0);
  hit.roughness = b.colorRoughness.w;
  hit.emission = select(0.0, -refl, refl < 0.0);
  hit.isGravityBody = 0.0;
  hit.isCharacter = 0.0;
  hit.isRing = 0.0;
  hit.uv = vec2f(0.0);
  return hit;
}

struct SceneTraceResult {
  hit: Hit,
  bodyDistance: f32,
}

fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {
  var hit = makeHit();

  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let center = s.centerRadius.xyz;
    let radius = s.centerRadius.w;
    let tSphere = intersectSphere(ro, rd, center, radius);
    if (tSphere > 0.0 && (hit.t < 0.0 || tSphere < hit.t)) {
      let pos = ro + rd * tSphere;
      hit.t = tSphere;
      hit.normal = normalize(pos - center);
      hit.color = s.colorReflectivity.xyz;
      hit.reflectivity = s.colorReflectivity.w;
      hit.roughness = s.roughnessEmission.x;
      hit.emission = s.roughnessEmission.y;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 0.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = f32(i);
      if (hit.emission > 0.001) {
        hit.color = vec3f(1.0, 0.64, 0.32);
      }
    }
  }

  for (var i = 0; i < boxCount(); i = i + 1) {
    let boxHit = intersectBox(ro, rd, boxes[i]);
    if (boxHit.t > 0.0 && (hit.t < 0.0 || boxHit.t < hit.t)) {
      hit = boxHit;
      hit.isRing = 0.0;
      let pos = ro + rd * hit.t;
      applyLabBoxMaterial(&hit, pos, boxes[i]);
    }
  }

  for (var i = 0; i < lineLightCount(); i = i + 1) {
    if (uLineLightDrawGeometry() < 0.5) { break; }
    let lineHit = intersectLineLight(ro, rd, lineLights[i]);
    if (lineHit.t > 0.0 && (hit.t < 0.0 || lineHit.t < hit.t)) {
      hit = lineHit;
      hit.isRing = 0.0;
    }
  }

  if (uCharacterPrimaryVisible() > 0.5) {
    let charHit = traceCharacter(ro, rd);
    if (charHit.t > 0.0 && (hit.t < 0.0 || charHit.t < hit.t)) {
      hit = charHit;
    }
  }

  if (skipRing < 0.5 && uGravityBodyRadius() > 0.5) {
    let tHoop = intersectOrbitalHoops(ro, rd);
    if (tHoop > 0.0 && (hit.t < 0.0 || tHoop < hit.t)) {
      hit.t = tHoop;
      hit.normal = orbitalHoopNormalAt(ro + rd * tHoop, rd);
      hit.color = vec3f(0.34, 0.46, 0.58);
      hit.reflectivity = 0.22;
      hit.roughness = 0.16;
      hit.emission = 0.035;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 0.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = -1.0;
    }
    let tRing = intersectOrbitalTube(ro, rd);
    if (tRing > 0.0 && (hit.t < 0.0 || tRing < hit.t)) {
      hit.t = tRing;
      hit.normal = orbitalTubeNormalAt(ro + rd * tRing, rd);
      hit.color = vec3f(0.96, 0.985, 1.0);
      hit.reflectivity = 0.08;
      hit.roughness = 0.008;
      hit.emission = 0.0;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 1.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = -1.0;
    }
  }

  let bodyHit = intersectGravityBodyHit(ro, rd);
  let tBody = bodyHit.t;
  if (tBody > 0.0 && uGravityBodyRadius() > 1.0 && (hit.t < 0.0 || tBody < hit.t)) {
    let pos = ro + rd * tBody;
    let bodyN = normalize(pos - uBodyCenter());
    let scale = 0.22;
    let lon = atan2(bodyN.z, bodyN.x) * uGravityBodyRadius() * scale;
    let lat = asin(clamp(bodyN.y, -1.0, 1.0)) * uGravityBodyRadius() * scale;
    let cx = floor(lon);
    let cz = floor(lat);
    var checker = ((cx + cz) - 2.0 * floor((cx + cz) / 2.0));
    if (checker < 0.0) { checker = checker + 2.0; }
    checker = step(1.0, checker);
    let darkAlbedo = 0.12;
    let lightAlbedo = 0.86;
    let mean = 0.5 * (darkAlbedo + lightAlbedo);
    let sign = checker * 2.0 - 1.0;
    let dist = length(pos - ro);
    let fade = clamp((dist - 7.0) / (120.0 - 7.0), 0.0, 1.0);
    let distContrast = mix(1.0, 0.45, fade);
    let fovFootprint = tBody * scale * tan(radians(uFov()) * 0.5) * 2.0 / max(uResolution().y, 1.0);
    let mipContrast = 1.0 - smoothstep(0.25, 0.95, fovFootprint);
    let contrast = distContrast * mix(1.0, mipContrast, u.renderParams.x);
    let amp = 0.5 * (lightAlbedo - darkAlbedo) * contrast;
    let filtered = mean + sign * amp;
    // Use the actual ray segment, not the camera's height above reference datum.
    let photoFootprint = dist * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0);
    let groundTex = sampleGroundTexture(bodyN, photoFootprint, rd);
    hit.t = tBody;
    // Terrain triangle normal when terrain owns the hit; else body-radial. Planet material retained.
    hit.normal = select(bodyN, bodyHit.normal, bodyHit.isTerrain > 0.5);
    hit.color = groundTex * 0.68;
    if (length(groundTex) < 0.001) {
      hit.color = vec3f(filtered);
    }
    hit.reflectivity = 0.0;
    hit.roughness = 0.82;
    hit.emission = 0.0;
    hit.isGravityBody = 1.0;
    hit.isCharacter = 0.0;
    hit.isRing = 0.0;
    hit.uv = vec2f(0.0);
    hit.sphereId = -1.0;
  }
  return SceneTraceResult(hit, tBody);
}

fn traceOpaqueSceneEx(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit {
  return traceOpaqueSceneResult(ro, rd, skipRing).hit;
}

fn traceSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {
  let opaque = traceOpaqueSceneResult(ro, rd, skipRing);
  var hit = opaque.hit;
  let water = intersectWaterSurface(ro, rd);
  if (water.x > 0.0 && (hit.t < 0.0 || water.x < hit.t)) {
    hit = makeHit();
    hit.t = water.x;
    hit.normal = water.yzw;
    hit.roughness = waterSurface[5];
    hit.isWater = 1.0;
  }
  return SceneTraceResult(hit, opaque.bodyDistance);
}

fn traceSceneEx(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit {
  return traceSceneResult(ro, rd, skipRing).hit;
}

fn traceScene(ro: vec3f, rd: vec3f) -> Hit {
  return traceSceneEx(ro, rd, 0.0);
}
`;
    if (options.orbitalGeometry !== false) return source;
    const marker = '\n  if (skipRing < 0.5 && uGravityBodyRadius() > 0.5) {';
    const start = source.indexOf(marker);
    const end = source.indexOf('\n  let bodyHit = intersectGravityBodyHit(ro, rd);', start);
    if (start < 0 || end < start || source.indexOf(marker, start + 1) !== -1) {
      throw Error('Canonical orbital scene branch changed');
    }
    // Topology only: retain the planet and every ordinary object query.
    return source.slice(0, start) + source.slice(end);
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRaySceneWGSL });
})();
