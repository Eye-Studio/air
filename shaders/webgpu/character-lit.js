(function () {
  function createCharacterLitWGSL(maxSpheres, maxBoxes, maxLineLights) {
    return `
struct CharUniforms {
  viewProj: mat4x4f,
  model: mat4x4f,
  sunDir: vec4f,
  scene: vec4f,
  lighting: vec4f,
};

struct SpherePrim {
  centerRadius: vec4f,
  colorReflectivity: vec4f,
  roughnessEmission: vec4f,
};

struct BoxPrim {
  centerHalfX: vec4f,
  axisXHalfY: vec4f,
  axisYHalfZ: vec4f,
  axisZReflectivity: vec4f,
  colorRoughness: vec4f,
  matTypePad: vec4f,
};

struct LineLightPrim {
  p0Radius: vec4f,
  p1Emission: vec4f,
  colorPad: vec4f,
};

@group(0) @binding(0) var<uniform> u: CharUniforms;
@group(0) @binding(1) var texSampler: sampler;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
@group(0) @binding(3) var normalMap: texture_2d<f32>;
@group(0) @binding(4) var metallicMap: texture_2d<f32>;
@group(0) @binding(5) var roughnessMap: texture_2d<f32>;
@group(0) @binding(6) var sceneColor: texture_2d<f32>;
@group(0) @binding(7) var sceneSampler: sampler;

@group(1) @binding(0) var<storage, read> spheres: array<SpherePrim, ${maxSpheres}>;
@group(1) @binding(1) var<storage, read> boxes: array<BoxPrim, ${maxBoxes}>;
@group(1) @binding(2) var<storage, read> lineLights: array<LineLightPrim, ${maxLineLights}>;

fn sphereCount() -> i32 { return i32(u.scene.x + 0.5); }
fn boxCount() -> i32 { return i32(u.scene.y + 0.5); }
fn lineLightCount() -> i32 { return i32(u.scene.z + 0.5); }
fn shadowsEnabled() -> f32 { return u.scene.w; }
fn labMode() -> f32 { return u.lighting.z; }

fn shadowRayOrigin(pos: vec3f, normal: vec3f, lightDir: vec3f) -> vec3f {
  let n = select(vec3f(0.0, 1.0, 0.0), normal, length(normal) > 0.25);
  return pos + n * 0.035 + lightDir * 0.003;
}

fn intersectSphereT(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> f32 {
  let oc = ro - center;
  let b = dot(oc, rd);
  let c = dot(oc, oc) - radius * radius;
  let h = b * b - c;
  if (h < 0.0) { return -1.0; }
  let s = sqrt(h);
  let t0 = -b - s;
  let t1 = -b + s;
  if (t0 > 0.001) { return t0; }
  if (t1 > 0.001) { return t1; }
  return -1.0;
}

fn intersectBoxT(ro: vec3f, rd: vec3f, b: BoxPrim) -> f32 {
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
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(lo.z, lo.y, axis == 1), lo.x, axis == 0);
    let d = select(select(ld.z, ld.y, axis == 1), ld.x, axis == 0);
    let half = select(select(h.z, h.y, axis == 1), h.x, axis == 0);
    if (abs(d) < 1.0e-8) {
      if (abs(o) > half) { return -1.0; }
      continue;
    }
    let t1 = (-half - o) / d;
    let t2 = (half - o) / d;
    let ta = min(t1, t2);
    let tb = max(t1, t2);
    tMin = max(tMin, ta);
    tMax = min(tMax, tb);
    if (tMin > tMax) { return -1.0; }
  }
  if (tMax < 0.001) { return -1.0; }
  return select(tMax, tMin, tMin > 0.001);
}

fn lineLightSampleVisibility(pos: vec3f, normal: vec3f, lightPos: vec3f) -> f32 {
  if (shadowsEnabled() < 0.5) { return 1.0; }
  let toLight = lightPos - pos;
  let distToLight = length(toLight);
  if (distToLight <= 0.04) { return 1.0; }
  let dir = toLight / distToLight;
  let ro = shadowRayOrigin(pos, normal, dir);
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let tS = intersectSphereT(ro, dir, s.centerRadius.xyz, s.centerRadius.w);
    if (tS > 0.015 && tS < distToLight - 0.02) { return 0.0; }
  }
  for (var b = 0; b < boxCount(); b = b + 1) {
    if (boxes[b].axisZReflectivity.w < 0.0) { continue; }
    let tB = intersectBoxT(ro, dir, boxes[b]);
    if (tB > 0.015 && tB < distToLight - 0.02) { return 0.0; }
  }
  return 1.0;
}

fn closestPointOnLineSegment(p: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let ab = b - a;
  let denom = dot(ab, ab);
  if (denom < 1.0e-8) { return a; }
  let t = clamp(dot(p - a, ab) / denom, 0.0, 1.0);
  return a + ab * t;
}

fn lineLightIrradiance(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, lampCol: vec3f, physicalRadius: f32) -> vec3f {
  let ba = b - a;
  let segLen = length(ba);
  if (segLen < 0.0001) { return vec3f(0.0); }
  let axis = ba / segLen;
  let ap = a - pos;
  let x0 = dot(ap, axis);
  let x1 = x0 + segLen;
  let perp = ap - axis * x0;
  let d = sqrt(max(dot(perp, perp), physicalRadius * physicalRadius));
  let integral = (atan(x1 / d) - atan(x0 / d)) / d;
  let closest = closestPointOnLineSegment(pos, a, b);
  let toClosest = closest - pos;
  let dist = length(toClosest);
  if (dist < 0.04) { return vec3f(0.0); }
  let ndotl = max(dot(normal, toClosest / dist), 0.0);
  if (ndotl <= 0.0) { return vec3f(0.0); }
  let visibility = lineLightSampleVisibility(pos, normal, closest);
  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);
  return lampCol * viewFactor * visibility;
}

fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0; i < lineLightCount(); i = i + 1) {
    let light = lineLights[i];
    let a = light.p0Radius.xyz;
    let b = light.p1Emission.xyz;
    let physicalRadius = light.p0Radius.w;
    let emission = light.p1Emission.w;
    let lampCol = light.colorPad.xyz;
    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius);
    // Match ray transport's continuous radiance response, including weak tails.
    sum = sum + surfColor * irr * emission;
  }
  return sum;
}

struct VSIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
};
struct VSOut {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) worldPos: vec3f,
  @location(2) uv: vec2f,
};

@vertex
fn vsMain(input: VSIn) -> VSOut {
  var result: VSOut;
  let wp = u.model * vec4f(input.position, 1.0);
  result.position = u.viewProj * wp;
  result.normal = normalize((u.model * vec4f(input.normal, 0.0)).xyz);
  result.worldPos = wp.xyz;
  result.uv = input.uv;
  return result;
}

@fragment
fn fsMain(input: VSOut) -> @location(0) vec4f {
  let uv = input.uv;
  let albedo = textureSample(colorMap, texSampler, uv).rgb;
  let nGeom = normalize(input.normal);
  let n = nGeom;
  let roughness = clamp(textureSample(roughnessMap, texSampler, uv).r, 0.04, 1.0);
  // The current metallic-named asset contains authored color, not a metal mask.
  let albedoLuma = dot(albedo, vec3f(0.299, 0.587, 0.114));
  let darkMask = 1.0 - smoothstep(0.12, 0.30, albedoLuma);
  let glassMask = 1.0 - smoothstep(0.08, 0.28, roughness);
  let visorMask = darkMask * glassMask;
  let worldPos = input.worldPos;
  let viewDir = normalize(select(vec3f(0.0, 0.0, 1.0), -worldPos, dot(worldPos, worldPos) > 1e-8));

  var color = vec3f(0.0);

  if (u.lighting.w > 1.5) {
    return vec4f(albedo, 1.0);
  }

  if (labMode() > 0.5) {
    let ambient = albedo * u.lighting.x;
    var direct = shadeLineLights(worldPos, n, albedo) * 1.8;
    let specPower = mix(32.0, 128.0, visorMask);
    for (var i = 0; i < lineLightCount(); i = i + 1) {
      let light = lineLights[i];
      let closest = closestPointOnLineSegment(worldPos, light.p0Radius.xyz, light.p1Emission.xyz);
      let toLight = closest - worldPos;
      let dist = length(toLight);
      if (dist < 0.04) { continue; }
      let lDir = toLight / dist;
      let ndh = max(dot(n, normalize(lDir + viewDir)), 0.0);
      let vis = lineLightSampleVisibility(worldPos, n, closest);
      direct = direct + vec3f(pow(ndh, specPower) * vis * visorMask * 0.35);
    }
    color = max(ambient + direct, albedo * 0.08);
  } else {
    let sunDir = normalize(u.sunDir.xyz);
    let ndl = max(dot(n, sunDir), 0.0);
    let sunCol = vec3f(1.0, 0.98, 0.94) * ndl * u.sunDir.w;
    let skyAmb = vec3f(0.74, 0.78, 0.84) * u.lighting.x;
    color = albedo * (sunCol * 0.85 + skyAmb * 1.15) + albedo * 0.015;
    let R = reflect(-viewDir, n);
    let reflClip = u.viewProj * vec4f(worldPos + R * 0.12, 1.0);
    var sceneUV = reflClip.xy / max(reflClip.w, 1e-4) * 0.5 + 0.5;
    sceneUV.y = 1.0 - sceneUV.y;
    let inBounds = sceneUV.x >= 0.0 && sceneUV.x <= 1.0 && sceneUV.y >= 0.0 && sceneUV.y <= 1.0;
    let sceneRefl = textureSample(sceneColor, sceneSampler, clamp(sceneUV, vec2f(0.0), vec2f(1.0))).rgb;
    let ndv = max(dot(n, viewDir), 0.0);
    let fresnel = 0.04 + (1.0 - 0.04) * pow(1.0 - ndv, 5.0);
    let reflWeight = select(0.0, visorMask * fresnel * 0.85, inBounds);
    color = color + sceneRefl * reflWeight;
  }

  return vec4f(color * u.lighting.y, 1.0);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuCharacterLit = { createCharacterLitWGSL };
})();
