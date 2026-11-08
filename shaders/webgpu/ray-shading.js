(function () {
  function createRayShadingWGSL({ pointDiffuseSky = false, physicalIndirect = false, renderSampleTick = false } = {}) {
    if (typeof pointDiffuseSky !== 'boolean') throw TypeError('Point diffuse sky must be boolean');
    if (typeof physicalIndirect !== 'boolean') throw TypeError('Physical indirect must be boolean');
    if (typeof renderSampleTick !== 'boolean') throw TypeError('Render sample tick must be boolean');
    let source = `
fn headlampSpotFactor(pos: vec3f) -> f32 {
  let beamDir = uPlayerLightDir();
  let toSurface = pos - u.playerLightPosIntensity.xyz;
  let axialDist = dot(toSurface, beamDir);
  if (axialDist < 0.02) { return 0.0; }
  let cosAngle = dot(beamDir, normalize(toSurface));
  let cosOuter = uPlayerLightCosOuter();
  if (cosAngle < cosOuter) { return 0.0; }
  // Float32 normalization can put cosAngle above one; keep pow on its real domain.
  let edgeT = clamp((cosAngle - cosOuter) / max(1.0 - cosOuter, 1e-4), 0.0, 1.0);
  let cone = smoothstep(0.0, 0.10, edgeT);
  let radialT = 1.0 - edgeT;
  let lens = 0.68 + 0.32 * pow(radialT, 1.12);
  let lampRadius = uHeadlampRadius();
  let penumbra = smoothstep(
    cosOuter - lampRadius / max(axialDist, 0.08),
    cosOuter + lampRadius * 0.35 / max(axialDist, 0.08),
    cosAngle
  );
  let distAtt = 1.0 / (1.0 + 0.10 * axialDist + 0.012 * axialDist * axialDist);
  return cone * lens * penumbra * distAtt;
}

fn shadeInternal(ro: vec3f, rd: vec3f, hit: Hit, allowMainShadows: f32, allowPlayerShadows: f32) -> vec3f {
  if (hit.emission > 0.001) { return hit.color * hit.emission; }
  let pos = ro + rd * hit.t;
  var groundSurface = 1.0 - smoothstep(2.0, 12.0, abs(heightAboveGravityBody(pos)));
  if (hit.isCharacter > 0.5) {
    groundSurface = 1.0 - smoothstep(0.5, 4.0, abs(heightAboveGravityBody(pos)));
  }
  var ambient = 0.0;
  if (u.flags2.x > 1.5) {
    ambient = 0.04 + 0.20 * max(hit.normal.y, 0.0);
  } else if (u.flags2.x > 0.5) {
    ambient = select(0.18, 0.10, uUseLabMaterials() > 0.5);
  }
  if (hit.isCharacter > 0.5 && uUseLabMaterials() > 0.5) {
    ambient = max(ambient, 0.38);
  }
  var outCol = hit.color * ambient;
  if (u.playerLightPosIntensity.w > 0.001) {
    let pL = u.playerLightPosIntensity.xyz - pos;
    let pDir = pL / max(length(pL), 0.05);
    let pDiff = max(dot(hit.normal, pDir), 0.0);
    let spot = headlampSpotFactor(pos);
    var pShadow = 1.0;
    if (allowPlayerShadows > 0.5 && pDiff > 0.0001 && spot > 0.0) {
      pShadow = headlampShadow(pos, hit.normal);
    }
    let pLight = pDiff * pShadow * spot * u.playerLightPosIntensity.w * 2.4;
    outCol = outCol + hit.color * u.playerLightColor.xyz * pLight;
  }
  if (lineLightCount() > 0) {
    var lineLightCol = shadeLineLights(pos, hit.normal, hit.color, allowMainShadows);
    if (hit.isCharacter > 0.5) {
      lineLightCol = lineLightCol * 1.8;
    }
    outCol = outCol + lineLightCol;
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001) {
    let sunDiff = softSunDiffuse(dot(hit.normal, sunDir));
    if (sunDiff > 0.0001) {
      var sunShadow = 1.0;
      if (allowMainShadows > 0.5) {
        sunShadow = directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody);
      }
      if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0) {
        let cloudShadowView = smoothstep(5000.0, 50000.0, uCameraHeight());
        let cloudShadow = exp(-cloudOpticalDepth(pos + hit.normal * 8.0, sunDir, -1.0) * 0.00008);
        sunShadow = sunShadow * mix(1.0, cloudShadow, cloudShadowView);
      }
      // A fully occluded solar term contributes nothing; retain the night tail below.
      if (sunShadow != 0.0) {
        var sunColor = vec3f(1.0);
        if (u.atmosphereParams.z > 0.5) {
          sunColor = sunAtmosphereColor(pos);
        }
        outCol = outCol + hit.color * sunColor * sunDiff * sunShadow * solarDiffuseRadianceScale(u.sunDirIntensity.w);
      }
    }
  }
  if (hit.isGravityBody > 0.5) {
    let ndotl = dot(hit.normal, sunDir);
    let nightSide = 1.0 - smoothstep(-0.08, 0.12, ndotl);
    let deepNight = 1.0 - smoothstep(-0.26, 0.02, ndotl);
    outCol = outCol * mix(1.0, 0.18, deepNight);
    let cityLights = sampleNightTexture(hit.normal);
    let cityLuma = dot(cityLights, vec3f(0.299, 0.587, 0.114));
    let cityMask = smoothstep(0.025, 0.22, cityLuma);
    let cityView = smoothstep(50000.0, 180000.0, uCameraHeight());
    let cityEmission = cityLights * vec3f(1.0, 0.78, 0.48) * cityMask * nightSide * cityView * 5.5;
    outCol = outCol + cityEmission;
  }
  return outCol;
}

fn shadeHit(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  return shadeInternal(ro, rd, hit, 1.0, 1.0);
}

fn shadeHitApprox(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  return shadeInternal(ro, rd, hit, 0.0, 0.0);
}

fn cosineHemisphere(normal: vec3f, seed: vec2f) -> vec3f {
  let r1 = hash(seed);
  let r2 = hash(seed + vec2f(37.2, 19.7));
  let phi = r1 * 6.2831853;
  let r = sqrt(r2);
  let local = vec3f(cos(phi) * r, sin(phi) * r, sqrt(max(1.0 - r2, 0.0)));
  let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(normal.y) > 0.92);
  let tangent = normalize(cross(helper, normal));
  let bitangent = cross(normal, tangent);
  return normalize(tangent * local.x + bitangent * local.y + normal * local.z);
}

fn indirectSunVisibility(pos: vec3f, normal: vec3f, sunDir: vec3f) -> f32 {
  let ro = pos + normal * 0.045 + sunDir * 0.02;
  for (var b = 0; b < boxCount(); b = b + 1) {
    let h = intersectBox(ro, sunDir, boxes[b]);
    if (h.t > 0.015) {
      return 0.0;
    }
  }
  let sunRadius = max(u.atmosphereParams.y * 2.25, 0.00001);
  var visibility = 1.0;
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - ro;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist <= radius * 1.001) { continue; }
    let sphereDir = toSphere / dist;
    let forward = dot(sphereDir, sunDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = radius / max(dist, radius + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - sunRadius);
    let outer = blockerRadius + sunRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  let tBody = intersectGravityBody(ro, sunDir);
  if (tBody > 0.0) {
    return 0.0;
  }
  if (characterShadowBlocked(ro, sunDir, 1.0e20)) {
    return 0.0;
  }
  return clamp(visibility, 0.0, 1.0);
}

fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit) -> vec3f {
  if (h.t < 0.0) {
    return getDiffuseSkyColor(rd) * 1.15;
  }
  if (h.emission > 0.001) {
    return h.color * h.emission;
  }
  let pos = ro + rd * h.t;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let sunDiff = max(dot(h.normal, sunDir), 0.0);
  var sunColor = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
  var sunVisible = 0.0;
  if (sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
  let direct = h.color * sunColor * sunDiff * sunVisible * solarDiffuseRadianceScale(u.sunDirIntensity.w);
  let sky = h.color * getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18)) * 0.030;
  return direct + sky;
}

fn pathMixBits(value: u32) -> u32 {
  var x = value;
  x = (x ^ (x >> 16u)) * 0x7feb352du;
  x = (x ^ (x >> 15u)) * 0x846ca68bu;
  return x ^ (x >> 16u);
}

fn pathCosineSample(pixel: vec2i, tick: u32, index: u32) -> vec3f {
  let seed = pathMixBits(bitcast<u32>(pixel.x))
    ^ pathMixBits(bitcast<u32>(pixel.y) + 0x9e3779b9u)
    ^ pathMixBits(tick + 0x85ebca6bu) ^ pathMixBits(index + 0xc2b2ae35u);
  let xi = vec2f(f32(pathMixBits(seed) >> 8u),
                 f32(pathMixBits(seed ^ 0x68bc21ebu) >> 8u)) / 16777216.0;
  // Four equal-area disk strata, lifted to the full cosine hemisphere.
  // No always-normal ray: it creates coherent projected objects on receivers.
  let r2 = (f32(index) + xi.x) * 0.25;
  let phi = xi.y * 6.28318530718;
  return vec3f(sqrt(r2) * cos(phi), sqrt(r2) * sin(phi), sqrt(1.0 - r2));
}

fn pathIndirect(ro: vec3f, rd: vec3f, hit: Hit, uv: vec2f) -> vec3f {
  if (hit.emission > 0.001 || hit.t > 80.0) {
    return vec3f(0.0);
  }
  let pos = ro + rd * hit.t;
  let n = hit.normal;
  let diffuseSurface = hit.color * clamp(1.0 - hit.reflectivity * 0.82, 0.12, 1.0);
  let basis = diskBasis(n);
  let pixel = vec2i(floor(uv * uResolution().y));
  let tick = u32(max(floor(uTime() * 60.0), 0.0));
  var indirect = vec3f(0.0);

  for (var i = 0; i < 4; i = i + 1) {
    let sampleDir = basis * pathCosineSample(pixel, tick, u32(i));
    let sampleRo = pos + n * 0.045 + sampleDir * 0.015;
    let h = traceScene(sampleRo, sampleDir);
    // Lambertian cos(theta)/pi cancels the cosine sampling PDF. Radiance
    // along the secondary ray does not have an extra distance attenuation.
    indirect = indirect + secondaryBounceRadiance(sampleRo, sampleDir, h);
  }

  // Misses already integrate visible sky. Adding the fixed-direction ambient
  // estimate again both double-counts it and stamps hard window-shaped patches.
  return diffuseSurface * indirect * (0.25 * 0.32);
}

fn glassFresnel(rd: vec3f, n: vec3f, R0: f32) -> f32 {
  let cosTheta = clamp(dot(-rd, n), 0.0, 1.0);
  return R0 + (1.0 - R0) * pow(1.0 - cosTheta, 5.0);
}

fn resolveSceneHit(ro: vec3f, rd: vec3f, skipRing: f32) -> Hit {
  // Canonical tracing already resolves terrain/body and initializes material flags.
  return traceSceneEx(ro, rd, skipRing);
}

fn addPathAtmosphere(sceneCol: vec3f, rd: vec3f, pathDist: f32) -> vec3f {
  if (u.atmosphereParams.z < 0.5 || pathDist < 50.0) {
    return sceneCol;
  }
  let atm = integrateAtmosphere(rd, pathDist);
  return sceneCol * (1.0 - atm.a) + atm.rgb;
}

struct GlassTransmissionLeg {
  exitRo: vec3f,
  exitDir: vec3f,
  behind: Hit,
  pathBehind: f32,
  transAcc: f32,
  behindDist: f32,
}

// One opaque shadeInternal site for transmission / surface / reflection legs.
// fullShade maps to shadeHit main=player=1. Else ordinary reflection useShaded flag.
fn glassOpaqueShade(ro: vec3f, rd: vec3f, hit: Hit, fullShade: f32, useShaded: f32) -> vec3f {
  if (hit.t < 0.0) {
    return getSkyColor(rd);
  }
  if (!(fullShade > 0.5) && !(useShaded > 0.5)) {
    return hit.color;
  }
  let mainShadows = select(u.flags1.z, 1.0, fullShade > 0.5);
  let playerShadows = select(u.flags1.z, 1.0, fullShade > 0.5);
  return shadeInternal(ro, rd, hit, mainShadows, playerShadows);
}

fn glassShadeLeg(
  ro: vec3f,
  rd: vec3f,
  hit: Hit,
  pathDist: f32,
  fullShade: f32,
  useShaded: f32,
  reflectPolicy: f32,
  applyAtm: f32
) -> vec3f {
  var resolved = hit;
  var dist = pathDist;
  // Transmission miss re-resolve (exact prior shadeTransmissionScene policy).
  if (reflectPolicy < 0.5 && fullShade > 0.5 && hit.t <= 0.0) {
    resolved = resolveSceneHit(ro, rd, 1.0);
    if (resolved.t < 0.0) {
      return getSkyColor(rd);
    }
    dist = resolved.t;
  }

  var col: vec3f;
  if (resolved.t < 0.0) {
    col = getSkyColor(rd);
  } else if (reflectPolicy > 0.5 && resolved.isWater > 0.5) {
    // Reflection only: composeWaterColor. Transmission still uses opaque shadeHit on water.
    col = composeWaterColor(ro, rd, resolved).rgb;
  } else {
    col = glassOpaqueShade(ro, rd, resolved, fullShade, useShaded);
    if (reflectPolicy > 0.5 && resolved.isGravityBody < 0.5) {
      col = attenuatePrimaryWater(ro, resolved, col);
    }
  }

  if (applyAtm > 0.5) {
    // Reflection skips atmosphere on gravity hits; transmission always applies.
    if (!(reflectPolicy > 0.5 && resolved.t >= 0.0 && resolved.isGravityBody > 0.5)) {
      col = addPathAtmosphere(col, rd, dist);
    }
  }
  return col;
}

fn shadeTransmissionScene(ro: vec3f, rd: vec3f, hit: Hit, pathDist: f32) -> vec3f {
  // Named policy entry: full shade + atmosphere, no water-compose upgrade.
  // Live composeGlassColor uses the dynamic loop; this wrapper is for the named API.
  return glassShadeLeg(ro, rd, hit, pathDist, 1.0, 1.0, 0.0, 1.0);
}

fn glassTransmissionPrepare(ro: vec3f, rd: vec3f, firstWall: Hit) -> GlassTransmissionLeg {
  let shellStep = 0.08;
  let eta = 1.0 / 1.12;
  let R0 = clamp(firstWall.reflectivity, 0.0, 1.0);
  let inside = insideOrbitalTube(uCamPos() - uBodyCenter());
  var transAcc = 1.0 - glassFresnel(rd, firstWall.normal, R0);
  var arcT = firstWall.t + shellStep;
  var exitRo: vec3f;
  var exitDir: vec3f;
  if (inside) {
    var thinDir = refract(rd, firstWall.normal, 1.0 / 1.035);
    if (dot(thinDir, thinDir) < 1e-8) {
      thinDir = rd;
    } else {
      thinDir = normalize(thinDir);
    }
    exitRo = ro + rd * firstWall.t + thinDir * shellStep;
    exitDir = thinDir;
  } else {
  var glassDir = refract(rd, firstWall.normal, eta);
  if (dot(glassDir, glassDir) < 1e-8) {
    glassDir = rd;
  } else {
    glassDir = normalize(glassDir);
  }
  exitRo = ro + rd * firstWall.t + glassDir * shellStep;
  let wall2 = traceSceneEx(exitRo, glassDir, 0.0);
  exitDir = glassDir;
  if (wall2.isRing > 0.5 && wall2.t > 0.05) {
    transAcc = transAcc * (1.0 - glassFresnel(glassDir, wall2.normal, R0));
    arcT = arcT + wall2.t + shellStep;
    exitRo = exitRo + glassDir * (wall2.t + shellStep);
    exitDir = refract(glassDir, -wall2.normal, 1.12);
    if (dot(exitDir, exitDir) < 1e-8) {
      exitDir = glassDir;
    } else {
      exitDir = normalize(exitDir);
    }
  }
  }

  let behindTrace = traceSceneResult(exitRo, exitDir, 1.0);
  let behind = behindTrace.hit;
  var pathBehind = select(0.0, behind.t, behind.t > 0.0);
  var behindDist: f32;
  if (inside) {
    behindDist = arcT + pathBehind;
  } else if (behind.t < 0.0) {
    let tEarth = behindTrace.bodyDistance;
    pathBehind = max(tEarth, 0.0);
    behindDist = select(arcT, arcT + tEarth, tEarth > 0.0);
  } else {
    behindDist = arcT + behind.t;
  }
  var prep: GlassTransmissionLeg;
  prep.exitRo = exitRo;
  prep.exitDir = exitDir;
  prep.behind = behind;
  prep.pathBehind = pathBehind;
  prep.transAcc = transAcc;
  prep.behindDist = behindDist;
  return prep;
}

fn glassTransmissionColor(ro: vec3f, rd: vec3f, firstWall: Hit) -> vec4f {
  let prep = glassTransmissionPrepare(ro, rd, firstWall);
  let sceneCol = shadeTransmissionScene(prep.exitRo, prep.exitDir, prep.behind, prep.pathBehind);
  return vec4f(sceneCol * prep.transAcc, prep.behindDist);
}

fn glassReflectionColor(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f {
  // Named policy entry; live composeGlassColor shades via the dynamic leg loop.
  // Atmosphere remains the caller's responsibility when used standalone.
  if (hit.t < 0.0) {
    return getSkyColor(rd);
  }
  let fullShade = select(0.0, 1.0, hit.isGravityBody > 0.5);
  return glassShadeLeg(ro, rd, hit, 0.0, fullShade, u.flags1.z, 1.0, 0.0);
}

fn glassSpecularGlint(rd: vec3f, n: vec3f, roughness: f32) -> vec3f {
  if (u.atmosphereParams.x < 0.5) {
    return vec3f(0.0);
  }
  if (insideOrbitalTube(uCamPos() - uBodyCenter())) {
    return vec3f(0.0);
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let viewDir = -rd;
  let specDir = reflect(-sunDir, n);
  let specPow = mix(32.0, 220.0, 1.0 - roughness);
  let spec = pow(max(dot(viewDir, specDir), 0.0), specPow);
  let grazing = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 1.6);
  let sunFace = smoothstep(-0.05, 0.25, dot(n, sunDir));
  return vec3f(1.0, 0.98, 0.92) * spec * grazing * sunFace * u.sunDirIntensity.w * 2.4;
}

fn composeGlassColor(ro: vec3f, rd: vec3f, hit: Hit) -> vec4f {
  let R0 = clamp(hit.reflectivity, 0.0, 1.0);
  let cameraInsideRing = insideOrbitalTube(uCamPos() - uBodyCenter());
  var fresnel = glassFresnel(rd, hit.normal, R0);
  if (cameraInsideRing) {
    fresnel = min(fresnel, 0.20);
  }
  let prep = glassTransmissionPrepare(ro, rd, hit);
  var surfMix = 0.04 * (1.0 - fresnel);
  var transmissionWeight = 1.0;
  var reflectionWeight = fresnel;
  if (cameraInsideRing) {
    surfMix = 0.012 * (1.0 - fresnel);
    transmissionWeight = 0.78;
    reflectionWeight = fresnel * 0.42;
  }

  var reflOrigin = ro;
  var reflDir = rd;
  var reflHit = hit;
  var reflPathDist = 0.0;
  var legCount = 2;
  if (u.flags0.w > 0.5) {
    reflDir = reflect(rd, hit.normal);
    reflOrigin = ro + rd * hit.t + hit.normal * 0.02;
    let reflectionTrace = traceSceneResult(reflOrigin, reflDir, 1.0);
    reflHit = reflectionTrace.hit;
    reflPathDist = select(0.0, reflHit.t, reflHit.t > 0.0);
    if (reflHit.t < 0.0) {
      let tEarth = reflectionTrace.bodyDistance;
      reflPathDist = max(tEarth, 0.0);
    }
    legCount = 3;
  }

  // Transmission, surface, and optional reflection share one glassShadeLeg call site.
  var color = vec3f(0.0);
  for (var legIndex = 0; legIndex < legCount; legIndex = legIndex + 1) {
    var legRo = ro;
    var legRd = rd;
    var legHit = hit;
    var pathDist = 0.0;
    var fullShade = 1.0;
    var useShaded = 1.0;
    var reflectPolicy = 0.0;
    var applyAtm = 0.0;
    var weight = surfMix;
    var scale = 1.0;
    if (legIndex == 0) {
      legRo = prep.exitRo;
      legRd = prep.exitDir;
      legHit = prep.behind;
      pathDist = prep.pathBehind;
      applyAtm = 1.0;
      weight = transmissionWeight;
      scale = prep.transAcc;
    } else if (legIndex == 2) {
      // Gravity keeps full shadeHit policy; ordinary reflection uses flags1.z; miss is sky.
      legRo = reflOrigin;
      legRd = reflDir;
      legHit = reflHit;
      pathDist = reflPathDist;
      fullShade = select(0.0, 1.0, reflHit.isGravityBody > 0.5);
      useShaded = u.flags1.z;
      reflectPolicy = 1.0;
      applyAtm = 1.0;
      weight = reflectionWeight;
    }
    color = color + glassShadeLeg(legRo, legRd, legHit, pathDist, fullShade, useShaded, reflectPolicy, applyAtm) * weight * scale;
  }
  color = color + glassSpecularGlint(rd, hit.normal, hit.roughness);
  if (uUseLabMaterials() < 0.5) {
    color = color + orbitalTubeHoopGlow(ro + rd * hit.t, ro, hit.normal);
  }
  return vec4f(color, prep.behindDist);
}

fn opaqueReflectionHitColor(ro: vec3f, rd: vec3f, hit: Hit, useShaded: f32, useApprox: f32) -> vec3f {
  if (hit.t < 0.0) {
    return getSkyColor(rd);
  }
  if (!(useShaded > 0.5)) { return hit.color; }
  // Keep all three lighting policies with one expensive shader call site.
  let mainShadows = select(u.flags1.z, 0.0, hit.isGravityBody > 0.5 || useApprox > 0.5);
  return shadeInternal(ro, rd, hit, mainShadows, u.flags1.z);
}

fn reflectionHitColor(ro: vec3f, rd: vec3f, hit: Hit, useShaded: f32, useApprox: f32) -> vec3f {
  if (hit.isWater > 0.5) { return composeWaterColor(ro, rd, hit).rgb; }
  let color = opaqueReflectionHitColor(ro, rd, hit, useShaded, useApprox);
  return attenuatePrimaryWater(ro, hit, color);
}

fn blurDisk3(index: i32) -> vec2f {
  if (index == 0) { return vec2f(-0.326, -0.406); }
  if (index == 1) { return vec2f(0.473, -0.480); }
  return vec2f(0.519, 0.767);
}

fn blurredReflection(origin: vec3f, reflDir: vec3f, baseHit: Hit, uv: vec2f) -> vec3f {
  var t = normalize(cross(reflDir, vec3f(0.0, 1.0, 0.0)));
  if (abs(reflDir.y) >= 0.99) {
    t = normalize(cross(reflDir, vec3f(1.0, 0.0, 0.0)));
  }
  let b = cross(reflDir, t);
  var samples = 1;
  if (u.flags1.y > 0.5) {
    if (baseHit.roughness < 0.20) { samples = 3; }
    else if (baseHit.roughness < 0.45) { samples = 4; }
    else { samples = 5; }
  }
  var blurAmount = baseHit.roughness * 0.52;
  let maxReflDist = max(u.params0.x, 0.001);
  var centerHitDist = 0.0;
  var centerIsEmissive = false;
  var acc = vec3f(0.0);
  var wsum = 0.0;
  // Center + up to 5 rough offsets share one trace/shade call site.
  var rayCount = 1;
  for (var i = 0; i < rayCount; i = i + 1) {
    var sampleDir = reflDir;
    var useApprox = 0.0;
    var w = 1.4;
    if (i > 0) {
      let oi = i - 1;
      if (u.flags1.y < 1.5) {
        let fi = f32(oi);
        let p = uv * uResolution() + vec2f(fi * 13.1, fi * 7.7);
        let r1 = hash(p);
        let r2 = hash(p + vec2f(31.7, 19.3));
        let angle = r1 * 6.2831853;
        let radius = sqrt(r2) * blurAmount;
        sampleDir = normalize(reflDir + (cos(angle) * t + sin(angle) * b) * radius);
      } else {
        let d = blurDisk3(oi);
        sampleDir = normalize(reflDir + (d.x * t + d.y * b) * blurAmount);
      }
      useApprox = 1.0;
      w = 0.85;
      if (u.flags1.y > 1.5) { w = 0.8; }
    }
    let h = traceScene(origin, sampleDir);
    var col = reflectionHitColor(origin, sampleDir, h, u.flags1.z, useApprox);
    if (i == 0) {
      centerHitDist = h.t;
      centerIsEmissive = h.emission > 0.001;
      if (h.t > 0.0) {
        let distScale = clamp(h.t * 0.18, 0.35, 1.0);
        blurAmount = blurAmount * distScale;
        let farK = clamp(h.t / maxReflDist, 0.0, 1.0);
        blurAmount = blurAmount * (1.0 + 1.2 * farK);
        if (h.t > maxReflDist * 0.75) { samples = max(2, samples - 1); }
        if (h.t > maxReflDist * 1.10) { samples = 1; }
      }
      if (blurAmount >= 0.001) { rayCount = 1 + samples; }
    } else {
      if (h.t > 0.0) {
        let reflFade = 1.0 - smoothstep(maxReflDist * 0.70, maxReflDist * 1.15, h.t);
        col = col * reflFade;
      }
      let sampleIsEmissive = h.emission > 0.001;
      if (centerHitDist > 0.0 && h.t > 0.0 && !centerIsEmissive && !sampleIsEmissive) {
        let dd = abs(h.t - centerHitDist);
        let bilateral = 1.0 - smoothstep(centerHitDist * 0.18, centerHitDist * 1.20, dd);
        w = w * max(0.22, bilateral);
      }
    }
    acc = acc + col * w;
    wsum = wsum + w;
  }
  return acc / max(wsum, 0.001);
}
`;
    if (renderSampleTick) {
      const tick = '  let tick = u32(max(floor(uTime() * 60.0), 0.0));';
      if (source.split(tick).length !== 2) throw Error('Indirect sample tick site changed');
      source = source.replace(tick, `  var tick = u32(max(floor(uTime() * 60.0), 0.0));
  // Zero preserves external fixture/older-host time sampling. Real hosts send
  // one exactly represented serial per real frame, shared by all its views.
  if (u.prevCamUp.w >= 1.0) { tick = u32(u.prevCamUp.w) - 1u; }`);
    }
    if (physicalIndirect) {
      const legacySun = `  var sunColor = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
  var sunVisible = 0.0;
  if (sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }`;
      const guardedSun = `  var sunColor = vec3f(1.0);
  var sunVisible = 0.0;
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
  // Extinction cannot contribute when this bounce has no direct solar light.
  if (sunVisible != 0.0 && u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }`;
      if (source.split(legacySun).length !== 2) throw Error('Indirect solar demand site changed');
      source = source.replace(legacySun, guardedSun);
      const missEnergy = 'return getDiffuseSkyColor(rd) * 1.15;';
      const hitSky = '  let sky = h.color * getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18)) * 0.030;\n  return direct + sky;';
      const average = 'return diffuseSurface * indirect * (0.25 * 0.32);';
      for (const token of [missEnergy, hitSky, average]) {
        if (source.split(token).length !== 2) throw Error('Indirect energy sites changed');
      }
      source = source.replace(missEnergy, 'return getDiffuseSkyColor(rd);')
        .replace(hitSky, '  return direct;')
        .replace(average, 'return diffuseSurface * indirect * 0.25;');
    }
    if (!pointDiffuseSky) return source;
    const start = source.indexOf('fn secondaryBounceRadiance(');
    const end = source.indexOf('\nfn pathMixBits(', start);
    const bounce = source.slice(start, end);
    const miss = 'getDiffuseSkyColor(rd)';
    const surface = 'getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18))';
    if (start < 0 || end < 0 || bounce.split(miss).length !== 2 || bounce.split(surface).length !== (physicalIndirect ? 1 : 2)) {
      throw Error('Point diffuse bounce sites changed');
    }
    return source.slice(0, start) + bounce
      .replace(miss, 'getDiffuseSkyColorAt(ro, rd)')
      .replace(surface, 'getDiffuseSkyColorAt(pos, normalize(h.normal + sunDir * 0.18))')
      + source.slice(end);
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(window.EngineShaderChunks.webgpuRay || {}, { createRayShadingWGSL });
})();
