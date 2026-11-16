// OFF pure source transform. No production factory or host imports this module.
// Exact legacy record-consuming functions are admission fixtures, not new math.
const legacy = {
  "1": {
    "direct-prepare.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  var color = vec3f(0.0);\n  if (hit.t < 0.0) { color = getPrimarySkyColor(rd); }\n  else if (hit.isRing > 0.5) { color = hit.color; }\n  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0, 0u, 1.0, 0u, 0u, array<f32, 9>(), 0u, array<DirectShadowSample, 5>());\n}"
    },
    "direct-shadow-prepare.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let emitter = directStageRecords[recordIndex].emitter;\n  directStageRecords[recordIndex].preparedEmitter = emitter + 1u;\n  directStageRecords[recordIndex].factor = 1.0;\n  directStageRecords[recordIndex].sampleCount = 0u;\n  for (var i = 0u; i < 5u; i++) { directStageRecords[recordIndex].samples[i] = DirectShadowSample(); }\n  if (emitter >= 1u) { directStageRecords[recordIndex].queryError = 1u; return; }\n\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5 || hit.emission > 0.001 || u.flags0.y < 0.5) { return; }\n  if (emitter == 0u) {\n    if (!(u.playerLightPosIntensity.w > 0.001)) { return; }\n    let pos = camPos + rd * hit.t;\n    let lightPos = u.playerLightPosIntensity.xyz;\n    let delta = lightPos - pos;\n    let distance = length(delta);\n    let pDiff = max(dot(hit.normal, delta / max(distance, 0.05)), 0.0);\n    if (!(pDiff > 0.0001 && headlampSpotFactor(pos) > 0.0) || distance < 0.04) { return; }\n    let direction = delta / distance;\n    let radius = max(uHeadlampRadius(), 0.01);\n    if (u.flags0.z < 0.5) {\n      directStageRecords[recordIndex].sampleCount = 1u;\n      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 0u);\n    } else if (u.flags0.z < 2.5) {\n      directStageRecords[recordIndex].sampleCount = 4u;\n      let basis = diskBasis(direction);\n      for (var i = 0u; i < 4u; i++) {\n        let ds = diskSample(i32(i));\n        let d = normalize(ds) * sqrt(length(ds));\n        let lp = lightPos + (basis[0] * d.x + basis[1] * d.y) * radius;\n        directShadowStore(recordIndex, i, pos, hit.normal, lp, 0u);\n      }\n    } else {\n      let origin = shadowRayOrigin(pos, hit.normal, direction);\n      let angular = radius / max(distance, radius + 0.0001);\n      let spheres = headlampSphereVisibilityAnalytic(pos, origin, direction, distance, angular);\n      let boxes = headlampBoxVisibilityAnalytic(pos, origin, direction, distance, angular);\n      directStageRecords[recordIndex].factor = spheres * boxes;\n      directStageRecords[recordIndex].sampleCount = 1u;\n      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 1u);\n    }\n    return;\n  }\n}",
      "directShadowStore": "fn directShadowStore(index:u32, lane:u32, pos:vec3f, normal:vec3f, lightPos:vec3f, kind:u32) {\n  let delta = lightPos - pos;\n  let distance = length(delta);\n  if (kind >= 2u && distance <= 0.04) {\n    directStageRecords[index].samples[lane].state = 4u;\n    return;\n  }\n  let direction = delta / distance;\n  let origin = shadowRayOrigin(pos, normal, direction);\n  var state = select(2u, 3u, kind < 2u || kind == 3u);\n  if ((kind == 0u || kind == 2u) && directShadowPrimitiveBlocked(origin, direction, distance)) { state = 1u; }\n  directStageRecords[index].samples[lane] = DirectShadowSample(origin, state, direction, distance);\n}"
    },
    "direct-shadow-body.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let lane = gid.z;\n  if (directStageRecords[recordIndex].preparedEmitter != directStageRecords[recordIndex].emitter + 1u) { return; }\n  if (lane >= directStageRecords[recordIndex].sampleCount || lane >= 5u) { return; }\n  let sample = directStageRecords[recordIndex].samples[lane];\n  if (sample.state != 2u) { return; }\n  let distance = intersectGravityBody(sample.origin, sample.direction);\n  var state = select(3u, 4u, directStageRecords[recordIndex].emitter == 0u);\n  if (distance > 0.015 && distance < sample.distance - 0.02) { state = 1u; }\n  directStageRecords[recordIndex].samples[lane].state = state;\n}"
    },
    "direct-shadow-character.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let lane = gid.z;\n  if (directStageRecords[recordIndex].preparedEmitter != directStageRecords[recordIndex].emitter + 1u) { return; }\n  if (lane >= directStageRecords[recordIndex].sampleCount || lane >= 5u) { return; }\n  let sample = directStageRecords[recordIndex].samples[lane];\n  if (sample.state != 3u) { return; }\n  var state = select(4u, 2u, directStageRecords[recordIndex].emitter == 0u);\n  if (characterShadowBlocked(sample.origin, sample.direction, sample.distance - 0.02)) { state = 1u; }\n  directStageRecords[recordIndex].samples[lane].state = state;\n}"
    },
    "direct-shadow-reduce.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let emitter = directStageRecords[recordIndex].emitter;\n  if (emitter >= 1u) { directStageRecords[recordIndex].queryError = 1u; return; }\n  let count = directStageRecords[recordIndex].sampleCount;\n  var visibility = directStageRecords[recordIndex].factor;\n  if (directStageRecords[recordIndex].preparedEmitter != emitter + 1u || count > 5u) {\n    directStageRecords[recordIndex].queryError = 1u;\n    directStageRecords[recordIndex].visibility[emitter] = 0.0;\n    directStageRecords[recordIndex].emitter = emitter + 1u;\n    directStageRecords[recordIndex].preparedEmitter = 0u;\n    return;\n  }\n  if (count > 0u) {\n    var sum = 0.0;\n    for (var i = 0u; i < count; i++) {\n      let state = directStageRecords[recordIndex].samples[i].state;\n      if (state == 4u) { sum += 1.0; }\n      else if (state != 1u) { directStageRecords[recordIndex].queryError = 1u; }\n    }\n    visibility *= sum / f32(count);\n  }\n  directStageRecords[recordIndex].visibility[emitter] = clamp(visibility, 0.0, 1.0);\n  directStageRecords[recordIndex].emitter = emitter + 1u;\n  directStageRecords[recordIndex].preparedEmitter = 0u;\n}"
    },
    "direct-lighting.wgsl": {
      "headlampShadow": "fn headlampShadow(pos:vec3f, normal:vec3f)->f32 { return directStageRecords[directShadowRecord].visibility[0]; }",
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  directShadowRecord = recordIndex;\n  if (directStageRecords[recordIndex].emitter != 1u || directStageRecords[recordIndex].queryError != 0u) {\n    directStageRecords[recordIndex].color = vec3f(0.0); return;\n  }\n  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);\n}"
    },
    "direct-solar-visibility.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  directStageRecords[recordIndex].solarVisibility = shadeSolarVisibility(camPos, rd, hit, 1.0);\n}"
    },
    "direct-solar-lighting.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  let prior = directStageRecords[recordIndex];\n  directStageRecords[recordIndex].color = shadeSolarInternal(camPos, rd, hit, 1.0, 1.0, prior.color, prior.solarVisibility);\n}"
    },
    "direct-compose.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  let lit = attenuatePrimaryWater(camPos, hit, directStageRecords[recordIndex].color);\n  textureStore(litColor, pixel, vec4f(lit, 1.0));\n}"
    }
  },
  "9": {
    "direct-prepare.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  var color = vec3f(0.0);\n  if (hit.t < 0.0) { color = getPrimarySkyColor(rd); }\n  else if (hit.isRing > 0.5) { color = hit.color; }\n  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0, 0u, 1.0, 0u, 0u, array<f32, 9>(), 0u, array<DirectShadowSample, 5>());\n}"
    },
    "direct-shadow-prepare.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let emitter = directStageRecords[recordIndex].emitter;\n  directStageRecords[recordIndex].preparedEmitter = emitter + 1u;\n  directStageRecords[recordIndex].factor = 1.0;\n  directStageRecords[recordIndex].sampleCount = 0u;\n  for (var i = 0u; i < 5u; i++) { directStageRecords[recordIndex].samples[i] = DirectShadowSample(); }\n  if (emitter >= 9u) { directStageRecords[recordIndex].queryError = 1u; return; }\n  if (lineLightCount() < 0 || lineLightCount() > 8) { directStageRecords[recordIndex].queryError = 1u; return; }\n\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5 || hit.emission > 0.001 || u.flags0.y < 0.5) { return; }\n  if (emitter == 0u) {\n    if (!(u.playerLightPosIntensity.w > 0.001)) { return; }\n    let pos = camPos + rd * hit.t;\n    let lightPos = u.playerLightPosIntensity.xyz;\n    let delta = lightPos - pos;\n    let distance = length(delta);\n    let pDiff = max(dot(hit.normal, delta / max(distance, 0.05)), 0.0);\n    if (!(pDiff > 0.0001 && headlampSpotFactor(pos) > 0.0) || distance < 0.04) { return; }\n    let direction = delta / distance;\n    let radius = max(uHeadlampRadius(), 0.01);\n    if (u.flags0.z < 0.5) {\n      directStageRecords[recordIndex].sampleCount = 1u;\n      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 0u);\n    } else if (u.flags0.z < 2.5) {\n      directStageRecords[recordIndex].sampleCount = 4u;\n      let basis = diskBasis(direction);\n      for (var i = 0u; i < 4u; i++) {\n        let ds = diskSample(i32(i));\n        let d = normalize(ds) * sqrt(length(ds));\n        let lp = lightPos + (basis[0] * d.x + basis[1] * d.y) * radius;\n        directShadowStore(recordIndex, i, pos, hit.normal, lp, 0u);\n      }\n    } else {\n      let origin = shadowRayOrigin(pos, hit.normal, direction);\n      let angular = radius / max(distance, radius + 0.0001);\n      let spheres = headlampSphereVisibilityAnalytic(pos, origin, direction, distance, angular);\n      let boxes = headlampBoxVisibilityAnalytic(pos, origin, direction, distance, angular);\n      directStageRecords[recordIndex].factor = spheres * boxes;\n      directStageRecords[recordIndex].sampleCount = 1u;\n      directShadowStore(recordIndex, 0u, pos, hit.normal, lightPos, 1u);\n    }\n    return;\n  }\n  let lightIndex = emitter - 1u;\n  if (lightIndex >= u32(lineLightCount())) { return; }\n  let light = lineLights[lightIndex];\n  let a = light.p0Radius.xyz;\n  let b = light.p1Emission.xyz;\n  if (length(b - a) < 0.0001) { return; }\n  let pos = camPos + rd * hit.t;\n  let closest = closestPointOnLineSegment(pos, a, b);\n  let delta = closest - pos;\n  let distance = length(delta);\n  if (distance < 0.04 || max(dot(hit.normal, delta / distance), 0.0) <= 0.0) { return; }\n  if (u.flags0.z > 2.5) {\n    var visibility = sphereLineLightVisibilityAnalytic(pos, a, b);\n    if (visibility > 0.0) { visibility *= boxLineLightVisibilityAnalytic(pos, hit.normal, a, b, light.p0Radius.w); }\n    directStageRecords[recordIndex].factor = visibility;\n    if (visibility <= 0.0) { return; }\n    directStageRecords[recordIndex].sampleCount = 5u;\n    let positions = array<f32, 5>(0.05, 0.25, 0.50, 0.75, 0.95);\n    for (var i = 0u; i < 5u; i++) { directShadowStore(recordIndex, i, pos, hit.normal, a + (b - a) * positions[i], 3u); }\n  } else if (u.flags0.z > 1.5) {\n    directStageRecords[recordIndex].sampleCount = 3u;\n    let positions = array<f32, 3>(0.18, 0.50, 0.82);\n    for (var i = 0u; i < 3u; i++) { directShadowStore(recordIndex, i, pos, hit.normal, a + (b - a) * positions[i], 2u); }\n  } else {\n    directStageRecords[recordIndex].sampleCount = 1u;\n    directShadowStore(recordIndex, 0u, pos, hit.normal, closest, 2u);\n  }\n}",
      "directShadowStore": "fn directShadowStore(index:u32, lane:u32, pos:vec3f, normal:vec3f, lightPos:vec3f, kind:u32) {\n  let delta = lightPos - pos;\n  let distance = length(delta);\n  if (kind >= 2u && distance <= 0.04) {\n    directStageRecords[index].samples[lane].state = 4u;\n    return;\n  }\n  let direction = delta / distance;\n  let origin = shadowRayOrigin(pos, normal, direction);\n  var state = select(2u, 3u, kind < 2u || kind == 3u);\n  if ((kind == 0u || kind == 2u) && directShadowPrimitiveBlocked(origin, direction, distance)) { state = 1u; }\n  directStageRecords[index].samples[lane] = DirectShadowSample(origin, state, direction, distance);\n}"
    },
    "direct-shadow-body.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let lane = gid.z;\n  if (directStageRecords[recordIndex].preparedEmitter != directStageRecords[recordIndex].emitter + 1u) { return; }\n  if (lane >= directStageRecords[recordIndex].sampleCount || lane >= 5u) { return; }\n  let sample = directStageRecords[recordIndex].samples[lane];\n  if (sample.state != 2u) { return; }\n  let distance = intersectGravityBody(sample.origin, sample.direction);\n  var state = select(3u, 4u, directStageRecords[recordIndex].emitter == 0u);\n  if (distance > 0.015 && distance < sample.distance - 0.02) { state = 1u; }\n  directStageRecords[recordIndex].samples[lane].state = state;\n}"
    },
    "direct-shadow-character.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let lane = gid.z;\n  if (directStageRecords[recordIndex].preparedEmitter != directStageRecords[recordIndex].emitter + 1u) { return; }\n  if (lane >= directStageRecords[recordIndex].sampleCount || lane >= 5u) { return; }\n  let sample = directStageRecords[recordIndex].samples[lane];\n  if (sample.state != 3u) { return; }\n  var state = select(4u, 2u, directStageRecords[recordIndex].emitter == 0u);\n  if (characterShadowBlocked(sample.origin, sample.direction, sample.distance - 0.02)) { state = 1u; }\n  directStageRecords[recordIndex].samples[lane].state = state;\n}"
    },
    "direct-shadow-reduce.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let emitter = directStageRecords[recordIndex].emitter;\n  if (emitter >= 9u) { directStageRecords[recordIndex].queryError = 1u; return; }\n  let count = directStageRecords[recordIndex].sampleCount;\n  var visibility = directStageRecords[recordIndex].factor;\n  if (directStageRecords[recordIndex].preparedEmitter != emitter + 1u || count > 5u) {\n    directStageRecords[recordIndex].queryError = 1u;\n    directStageRecords[recordIndex].visibility[emitter] = 0.0;\n    directStageRecords[recordIndex].emitter = emitter + 1u;\n    directStageRecords[recordIndex].preparedEmitter = 0u;\n    return;\n  }\n  if (count > 0u) {\n    var sum = 0.0;\n    for (var i = 0u; i < count; i++) {\n      let state = directStageRecords[recordIndex].samples[i].state;\n      if (state == 4u) { sum += 1.0; }\n      else if (state != 1u) { directStageRecords[recordIndex].queryError = 1u; }\n    }\n    visibility *= sum / f32(count);\n  }\n  directStageRecords[recordIndex].visibility[emitter] = clamp(visibility, 0.0, 1.0);\n  directStageRecords[recordIndex].emitter = emitter + 1u;\n  directStageRecords[recordIndex].preparedEmitter = 0u;\n}"
    },
    "direct-lighting.wgsl": {
      "headlampShadow": "fn headlampShadow(pos:vec3f, normal:vec3f)->f32 { return directStageRecords[directShadowRecord].visibility[0]; }",
      "lineLightIrradiance": "fn lineLightIrradiance(pos: vec3f, normal: vec3f, a: vec3f, b: vec3f, lampCol: vec3f, physicalRadius: f32, allowShadows: f32) -> vec3f {\n  let ba = b - a;\n  let segLen = length(ba);\n  if (segLen < 0.0001) { return vec3f(0.0); }\n\n  let axis = ba / segLen;\n  let ap = a - pos;\n  let x0 = dot(ap, axis);\n  let x1 = x0 + segLen;\n  let perp = ap - axis * x0;\n  let d = sqrt(max(dot(perp, perp), physicalRadius * physicalRadius));\n  let integral = (atan(x1 / d) - atan(x0 / d)) / d;\n  let closest = closestPointOnLineSegment(pos, a, b);\n  let toClosest = closest - pos;\n  let dist = length(toClosest);\n  if (dist < 0.04) { return vec3f(0.0); }\n  let ndotl = max(dot(normal, toClosest / dist), 0.0);\n  if (ndotl <= 0.0) { return vec3f(0.0); }\n\n  let visibility = directStageRecords[directShadowRecord].visibility[directShadowLight + 1u];\n\n  // Projected emitter width and Lambert's 1/pi convert radiance to diffuse\n  // outgoing radiance. The line approximation cannot subtend more than a hemisphere.\n  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);\n  return lampCol * viewFactor * visibility;\n}",
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  directShadowRecord = recordIndex;\n  if (directStageRecords[recordIndex].emitter != 9u || directStageRecords[recordIndex].queryError != 0u) {\n    directStageRecords[recordIndex].color = vec3f(0.0); return;\n  }\n  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);\n}"
    },
    "direct-solar-visibility.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  directStageRecords[recordIndex].solarVisibility = shadeSolarVisibility(camPos, rd, hit, 1.0);\n}"
    },
    "direct-solar-lighting.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n  let prior = directStageRecords[recordIndex];\n  directStageRecords[recordIndex].color = shadeSolarInternal(camPos, rd, hit, 1.0, 1.0, prior.color, prior.solarVisibility);\n}"
    },
    "direct-compose.wgsl": {
      "directMain": "fn directMain(@builtin(global_invocation_id) gid: vec3u) {\n  let pixel = glassTilePixel(gid);\n  let dims = textureDimensions(gbufHit0);\n  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }\n  let recordIndex = glassTileRecordIndex(gid);\n  if (recordIndex >= arrayLength(&directStageRecords)) { return; }\n  let baseUv = proScreenUv(pixel, dims);\n  let hit = loadPrimaryHit(pixel);\n  let camPos = uCamPos();\n  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);\n  let lit = attenuatePrimaryWater(camPos, hit, directStageRecords[recordIndex].color);\n  textureStore(litColor, pixel, vec4f(lit, 1.0));\n}"
    }
  }
};

const legacyLineSum = "fn shadeLineLights(pos: vec3f, normal: vec3f, surfColor: vec3f, allowShadows: f32) -> vec3f {\n  var sum = vec3f(0.0);\n  for (var i = 0; i < lineLightCount(); i = i + 1) {\n    let light = lineLights[i];\n    let a = light.p0Radius.xyz;\n    let b = light.p1Emission.xyz;\n    let physicalRadius = light.p0Radius.w;\n    let emission = light.p1Emission.w;\n    let lampCol = light.colorPad.xyz;\n    directShadowLight = u32(i);\n    let irr = lineLightIrradiance(pos, normal, a, b, lampCol, physicalRadius, allowShadows);\n    // Keep the continuous tail: a pre-emission cutoff becomes a visible contour.\n    let energy = emission;\n    sum = sum + surfColor * irr * energy;\n  }\n  return sum;\n}";

function once(source, before, after) {
  if (!before || source.split(before).length !== 2) throw Error('Emitter batch source drift');
  return source.replace(before, after);
}

/** Loop interchange only: E independent legacy 240B records per logical pixel.
 * The caller owns allocation, tile sizing, dispatch, GPU validation and opt-in.
 */
export function batchDirectLocalEmitters(graph, {functionRange, selectStageModuleSource} = {}) {
  const m = graph?.manifest;
  const E = m?.shadowQueries?.emitters;
  const expected = legacy[E] && structuredClone(legacy[E]);
  if (expected && graph.files?.['direct-prepare.wgsl']?.includes('color = getPrimarySkyColorFromProMiss(rd);')) {
    expected['direct-prepare.wgsl'].directMain = expected['direct-prepare.wgsl'].directMain
      .replace('color = getPrimarySkyColor(rd);', 'color = getPrimarySkyColorFromProMiss(rd);');
  }
  const fail = () => { throw Error('Emitter batch legacy source/contract drift'); };
  if (typeof functionRange !== 'function' || typeof selectStageModuleSource !== 'function'
      || ![1,9].includes(E) || !expected || m.bytesPerPixel !== 240 || m.recordType !== 'DirectCompactPixel'
      || m.primaryWater !== false || m.apertureSampleABI || m.tileABI?.bytes !== 16
      || m.shadowQueries.version !== 1 || m.shadowQueries.dispatch
      || m.shadowQueries.samples !== 5 || m.shadowQueries.sampleStride !== 32
      || m.shadowQueries.visibilityOffset !== 32 || m.shadowQueries.samplesOffset !== 80
      || m.shadowQueries.errorOffset !== 28 || m.recordsPerPixel || m.emitterBatch
      || m.layouts?.DirectCompactPixel?.stride !== 240
      || m.layouts.DirectCompactPixel.size !== 240
      || m.layouts.DirectCompactPixel.alignment !== 16
      || m.layouts.DirectShadowSample?.size !== 32 || m.layouts.DirectShadowSample.stride !== 32
      || m.layouts.DirectShadowSample.alignment !== 16
      || JSON.stringify(m.layouts.DirectShadowSample.members) !== JSON.stringify([
        {name:'origin',type:'vec3f',offset:0},{name:'state',type:'u32',offset:12},
        {name:'direction',type:'vec3f',offset:16},{name:'distance',type:'f32',offset:28}])
      || m.layouts.DirectCompactPixel.members.map(x => `${x.name}:${x.type}`).join('|')
        !== 'color:vec3f|solarVisibility:f32|emitter:u32|factor:f32|sampleCount:u32|queryError:u32|visibility:array<f32,9>|preparedEmitter:u32|samples:array<DirectShadowSample,5>'
      || JSON.stringify(m.layouts.DirectCompactPixel.members.map(x => x.offset))
        !== '[0,12,16,20,24,28,32,68,80]'
      || Object.keys(graph.files).join() !== Object.keys(expected).join()) fail();
  const local = ['directShadowPrepare', 'directShadowBody', 'directShadowCharacter',
    'directShadowBody', 'directShadowReduce'];
  const tail = ['directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose'];
  const schedule = ['directPrepare', ...Array.from({length:E}, () => local).flat(), ...tail];
  if (JSON.stringify(Array.from(m.executionStageIds ?? [])) !== JSON.stringify(schedule)
      || m.stageCatalog?.length !== 9) fail();
  for (const [i, file] of Object.keys(expected).entries()) {
    const stage = m.stageCatalog[i];
    const id = file.slice(0, -5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (stage.file !== file || stage.id !== id || Boolean(stage.readonly) !== (id === 'directCompose')
        || stage.workgroupsZ !== (/Body|Character/.test(id) ? 5 : 1)) fail();
    const source = graph.files[file];
    if (functionRange(source, 'glassTileRecordIndex').text !== `fn glassTileRecordIndex(gid: vec3u) -> u32 {
  return gid.y * glassTile.extent.x + gid.x;
}` || functionRange(source, 'glassTilePixel').text !== `fn glassTilePixel(gid: vec3u) -> vec2i {
  if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { return vec2i(-1, -1); }
  return proPixelCoord(vec3u(gid.xy + glassTile.origin, 0u));
}`) fail();
    if (E === 9 && file === 'direct-lighting.wgsl'
        && functionRange(source, 'shadeLineLights').text !== legacyLineSum) fail();
    if (source.match(/struct DirectShadowSample\s*\{[^}]*\}/)?.[0] !== `struct DirectShadowSample {
  origin: vec3f, state: u32,
  direction: vec3f, distance: f32,
}`) fail();
    const consumers = {};
    for (const match of source.matchAll(/fn\s+(\w+)\s*\(/g)) {
      const text = functionRange(source, match[1]).text;
      if (text.includes('directStageRecords') || match[1] === 'directMain') consumers[match[1]] = text;
    }
    if (JSON.stringify(consumers) !== JSON.stringify(expected[file])) fail();
    const declaration = source.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
    if (declaration !== `struct DirectCompactPixel {
  color: vec3f, solarVisibility: f32,
  emitter: u32, factor: f32, sampleCount: u32, queryError: u32,
  visibility: array<f32, 9>,
  preparedEmitter: u32,
  samples: array<DirectShadowSample, 5>,
}` || (source.match(/glassTileRecordIndex\(gid\)/g) || []).length !== 1) fail();
  }
  // Preserve the single-emitter control byte-for-byte, including its manifest.
  if (E === 1) return graph;
  const files = {};
  for (const [file, source] of Object.entries(graph.files)) {
    let main = expected[file].directMain;
    const isLocal = file.startsWith('direct-shadow-');
    const isLane = /-(body|character)\.wgsl$/.test(file);
    const perEmitter = isLocal || file === 'direct-prepare.wgsl';
    const address = `  let logicalRecord = glassTileRecordIndex(gid);
  let recordCapacity = arrayLength(&directStageRecords);
  if (logicalRecord >= recordCapacity / 9u) { return; }
  let baseRecord = logicalRecord * 9u;
${perEmitter ? `  let batchEmitter = ${isLane ? 'gid.z / 5u' : 'gid.z'};
  if (batchEmitter >= 9u) { return; }
  let recordIndex = baseRecord + batchEmitter;` : `  if (gid.z != 0u) { return; }
  let recordIndex = baseRecord;`}`;
    main = once(main, '  let recordIndex = glassTileRecordIndex(gid);', address);
    if (isLane) main = once(main, '  let lane = gid.z;', '  let lane = gid.z % 5u;');
    if (file === 'direct-prepare.wgsl') {
      main = once(main, 'DirectCompactPixel(color, 1.0, 0u,', 'DirectCompactPixel(color, 1.0, batchEmitter,');
    }
    if (file === 'direct-lighting.wgsl') {
      main = once(main, `  if (directStageRecords[recordIndex].emitter != 9u || directStageRecords[recordIndex].queryError != 0u) {
    directStageRecords[recordIndex].color = vec3f(0.0); return;
  }`, `  for (var e = 0u; e < 9u; e++) {
    if (directStageRecords[baseRecord + e].emitter != e + 1u
        || directStageRecords[baseRecord + e].preparedEmitter != 0u
        || directStageRecords[baseRecord + e].queryError != 0u) {
      directStageRecords[recordIndex].color = vec3f(0.0); return;
    }
  }`);
    }
    let code = once(source, expected[file].directMain, main);
    if (file === 'direct-lighting.wgsl') {
      code = once(code,
        'directStageRecords[directShadowRecord].visibility[directShadowLight + 1u]',
        'directStageRecords[directShadowRecord + directShadowLight + 1u].visibility[directShadowLight + 1u]');
    }
    files[file] = selectStageModuleSource(code, 'directMain');
  }
  const executionStageIds = ['directPrepare', ...local, ...tail];
  return {...graph, files, manifest:{...structuredClone(m),
    bytesPerRecord:240, recordsPerPixel:E, bytesPerPixel:240 * E,
    emitterBatch:{version:1, legacyRecordABI:true},
    stageCatalog:m.stageCatalog.map(stage => ({...stage,
      workgroupsZ:stage.id === 'directPrepare' || stage.id === 'directShadowPrepare'
        || stage.id === 'directShadowReduce' ? E
        : /Body|Character/.test(stage.id) ? 5 * E : 1})),
    executionStageIds,
    stageOrder:executionStageIds.map(id => id.slice(6).replace(/^./, c => c.toLowerCase())),
    memoryExamples:m.memoryExamples.map(({width, height}) => ({width, height,
      bytes:width * height * 240 * E, MiB:width * height * 240 * E / 1048576})),
    execution:'Prepare all emitter records; producer-all -> body-all -> character-all -> body-all -> reduce-all; unchanged local accumulation -> solar visibility -> solar color -> compose.',
  }};
}
