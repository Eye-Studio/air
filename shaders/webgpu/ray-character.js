(function () {
  function createRayCharacterWGSL() {
    return `
fn charTriPos(tri: i32, slot: i32) -> vec3f {
  let b = tri * 16 + slot * 3;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}

fn charTriUv(tri: i32, slot: i32) -> vec2f {
  let b = tri * 16 + 9 + slot * 2;
  return vec2f(characterTris[b + 0], characterTris[b + 1]);
}

fn useCharacterShadowFallback() -> bool {
  return characterCapsuleCount() <= 0 && characterTriCount() <= 0 && u.characterShadow.w > 0.0;
}

fn charCapsuleA(index: i32) -> vec3f {
  let b = characterCapsuleBase() + index * 8;
  return vec3f(characterTris[b + 0], characterTris[b + 1], characterTris[b + 2]);
}

fn charCapsuleB(index: i32) -> vec3f {
  let b = characterCapsuleBase() + index * 8;
  return vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
}

fn charCapsuleRadius(index: i32) -> f32 {
  let b = characterCapsuleBase() + index * 8;
  return characterTris[b + 3];
}

fn characterShadowUpDir() -> vec3f {
  if (uUseLabMaterials() > 0.5 || uGravityBodyRadius() <= 0.5) {
    return vec3f(0.0, 1.0, 0.0);
  }
  let centerWorld = u.characterShadow.xyz + uRenderOrigin();
  let up = centerWorld - uBodyCenter();
  let upLen = length(up);
  if (upLen <= 1.0e-5) {
    return vec3f(0.0, 1.0, 0.0);
  }
  return up / upLen;
}

fn characterShadowHitDistance(ro: vec3f, rd: vec3f, maxDist: f32) -> f32 {
  let capsuleCount = characterCapsuleCount();
  if (capsuleCount > 0) {
    var best = -1.0;
    for (var i = 0; i < capsuleCount; i = i + 1) {
      let t = intersectCapsule(ro, rd, charCapsuleA(i), charCapsuleB(i), charCapsuleRadius(i));
      if (t > 0.0 && t < maxDist && (best < 0.0 || t < best)) {
        best = t;
      }
    }
    return best;
  }
  if (!useCharacterShadowFallback()) {
    return -1.0;
  }
  let radius = u.characterShadow.w;
  let up = characterShadowUpDir();
  let halfSegment = radius * 3.0;
  let a = u.characterShadow.xyz - up * halfSegment;
  let b = u.characterShadow.xyz + up * halfSegment;
  let t = intersectCapsule(ro, rd, a, b, radius);
  if (t > 0.0 && t < maxDist) {
    return t;
  }
  return -1.0;
}

fn characterShadowBlocked(ro: vec3f, rd: vec3f, maxDist: f32) -> bool {
  return characterShadowHitDistance(ro, rd, maxDist) > 0.0;
}

fn intersectTriangle(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> vec4f {
  let e1 = v1 - v0;
  let e2 = v2 - v0;
  let p = cross(rd, e2);
  let det = dot(e1, p);
  if (abs(det) < 1e-7) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let invDet = 1.0 / det;
  let tvec = ro - v0;
  let u = dot(tvec, p) * invDet;
  if (u < 0.0 || u > 1.0) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let q = cross(tvec, e1);
  let v = dot(rd, q) * invDet;
  if (v < 0.0 || u + v > 1.0) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  let t = dot(e2, q) * invDet;
  if (t <= 0.001) {
    return vec4f(-1.0, 0.0, 0.0, 0.0);
  }
  return vec4f(t, u, v, 1.0);
}

fn applyCharacterNormal(n: vec3f, uv: vec2f) -> vec3f {
  let rawMapN = textureSampleLevel(characterNormalMap, groundSampler, uv, 0.0).rgb * 2.0 - 1.0;
  let mapN = normalize(vec3f(rawMapN.x * 2.0, rawMapN.y * 2.0, rawMapN.z));
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.92);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  return normalize(t * mapN.x + b * mapN.y + n * mapN.z);
}

fn traceCharacter(ro: vec3f, rd: vec3f) -> Hit {
  var hit = makeHit();
  let count = characterTriCount();
  if (count <= 0) {
    return hit;
  }
  for (var i = 0; i < count; i = i + 1) {
    let v0 = charTriPos(i, 0);
    let v1 = charTriPos(i, 1);
    let v2 = charTriPos(i, 2);
    let triHit = intersectTriangle(ro, rd, v0, v1, v2);
    if (triHit.x > 0.0 && (hit.t < 0.0 || triHit.x < hit.t)) {
      let w = 1.0 - triHit.y - triHit.z;
      let uv0 = charTriUv(i, 0);
      let uv1 = charTriUv(i, 1);
      let uv2 = charTriUv(i, 2);
      let uv = uv0 * w + uv1 * triHit.y + uv2 * triHit.z;
      let e1 = v1 - v0;
      let e2 = v2 - v0;
      var n = normalize(cross(e1, e2));
      if (dot(n, rd) > 0.0) {
        n = -n;
      }
      n = applyCharacterNormal(n, uv);
      let rawAlbedo = textureSampleLevel(characterColorMap, groundSampler, uv, 0.0).rgb;
      let roughness = clamp(textureSampleLevel(characterRoughnessMap, groundSampler, uv, 0.0).r, 0.04, 1.0);
      let albedoLuma = dot(rawAlbedo, vec3f(0.299, 0.587, 0.114));
      let visorMask = 1.0 - smoothstep(0.12, 0.30, albedoLuma);
      let rawMapN = textureSampleLevel(characterNormalMap, groundSampler, uv, 0.0).rgb * 2.0 - 1.0;
      let relief = clamp(1.0 - rawMapN.z, 0.0, 1.0);
      let seamShade = clamp((0.66 - roughness) * 0.58 + relief * 0.18, 0.0, 0.22);
      let suitAlbedo = clamp(rawAlbedo * vec3f(0.985, 0.988, 0.995) * (1.0 - seamShade), vec3f(0.0), vec3f(1.0));
      let visorAlbedo = vec3f(0.018, 0.02, 0.024);
      let albedo = mix(suitAlbedo, visorAlbedo, visorMask);
      hit.t = triHit.x;
      hit.normal = n;
      hit.color = albedo;
      hit.reflectivity = mix(0.03, 0.62, visorMask);
      hit.roughness = mix(0.10, clamp(0.70 + roughness * 0.18, 0.70, 0.90), 1.0 - visorMask);
      hit.emission = 0.0;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 1.0;
      hit.isRing = 0.0;
      hit.uv = uv;
    }
  }
  return hit;
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayCharacterWGSL });
})();
