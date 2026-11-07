
struct Frame { atmosphereParams: vec4f, atmosphereColor: vec4f, sunDirIntensity: vec4f }
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
var<private> u: Frame;
var<private> camera: vec3f;
const SURFACE_RAY_BIAS = 2.0;
const BODY_ATMOSPHERE_THICKNESS = 100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
fn uCamPos() -> vec3f { return camera; }
fn uBodyCenter() -> vec3f { return vec3f(0,-6371000,0); }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
// Controlled spherical geometry, not the production relief solver or altitude ABI.
fn heightAboveGravityBody(pos: vec3f) -> f32 { return length(pos-uBodyCenter())-uGravityBodyRadius(); }
fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {
  let p = ro-uBodyCenter(); let b = dot(p,rd); let c = dot(p,p)-radius*radius;
  let d = b*b-c; if (d < 0.0) { return vec2f(-1.0); }
  return vec2f(-b-sqrt(d), -b+sqrt(d));
}
fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
  let range = intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius());
  if (range.x > 0.001) { return range.x; }
  if (range.y > 0.001) { return range.y; }
  return -1.0;
}

// Relative engine radiometry: retain the existing unit-albedo Lambertian
// reference. Irradiance E = pi * L at normal incidence; phases use E, not L.
const SOLAR_DIFFUSE_PER_UNIT: f32 = 0.06;
const SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT * 3.141592653589793;
fn solarDiffuseRadianceScale(intensity: f32) -> f32 {
  return max(intensity, 0.0) * SOLAR_DIFFUSE_PER_UNIT;
}
fn solarIrradiance(intensity: f32) -> f32 {
  return max(intensity, 0.0) * SOLAR_IRRADIANCE_PER_UNIT;
}


fn atmosphereDensity(pos: vec3f, scaleHeight: f32) -> f32 {
  let h = max(heightAboveGravityBody(pos), 0.0);
  return exp(-h / scaleHeight);
}

fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {
  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);
  if (range.y <= 0.0) {
    return 0.0;
  }
  let rayLen = max(range.y, 0.0);
  let stepLen = rayLen / 4.0;
  var od = 0.0;
  for (var i = 0; i < 4; i = i + 1) {
    let fi = (f32(i) + 0.5) / 4.0;
    let samplePos = pos + sunDir * rayLen * fi;
    od = od + atmosphereDensity(samplePos, scaleHeight) * stepLen;
  }
  return od;
}

fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {
  if (u.atmosphereParams.z < 0.5) {
    return vec4f(0.0);
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, atmosphereRadius);
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  if (pathEnd <= pathStart) { return vec4f(0.0); }
  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return vec4f(0.0);
  }

  let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
  let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
  let extinction = betaR + betaM;
  let mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  let phaseR = 0.0596831 * (1.0 + mu * mu);
  let g = 0.76;
  let phaseM = 0.0795775 * ((1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 0.001), 1.5));

  let stepLen = path / 12.0;
  var transView = vec3f(1.0);
  var scatter = vec3f(0.0);
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    let density = atmosphereDensity(samplePos, scaleHeight);
    let segmentTransmittance = exp(-extinction * density * stepLen);
    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    if (odSun >= 0.0) {
      let transSun = exp(-extinction * odSun);
      let scatterCoeff = betaR * phaseR + betaM * phaseM;
      // Exact constant-source integration within this density sample. This
      // avoids left-endpoint over-scattering on optically thick segments.
      let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance);
      scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);
    }
    transView = transView * segmentTransmittance;
  }
  let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);
  return vec4f(scatter, alpha);
}

fn integrateAtmosphere(rd: vec3f, maxDist: f32) -> vec4f {
  return integrateAtmosphereSegment(rd, maxDist, true);
}

fn integrateAtmosphereToResolvedSurface(rd: vec3f, surfaceDist: f32) -> vec4f {
  if (!(surfaceDist > 0.0)) { return vec4f(0.0); }
  return integrateAtmosphereSegment(rd, surfaceDist, false);
}
fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {
  if (u.atmosphereParams.z < 0.5) {
    return vec4f(0.0);
  }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  let localUp = normalize(uCamPos() - uBodyCenter());
  let atmosphereThickness = max(BODY_ATMOSPHERE_THICKNESS * u.atmosphereColor.x, 0.1);
  let atmosphereRadius = uGravityBodyRadius() + atmosphereThickness;
  let scaleHeight = BODY_ATMOSPHERE_SCALE_HEIGHT;
  let range = intersectGravityBodyShellRange(uCamPos(), rd, atmosphereRadius);
  let pathStart = max(range.x, 0.0);
  var pathEnd = range.y;
  if (maxDist > 0.0) {
    pathEnd = min(pathEnd, maxDist);
  }
  if (pathEnd <= pathStart) { return vec4f(0.0); }
  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }
  let path = max(pathEnd - pathStart, 0.0);
  if (path <= 0.0001) {
    return vec4f(0.0);
  }

  let betaR = vec3f(5.802e-6, 13.558e-6, 33.100e-6) * u.atmosphereParams.w;
  let betaM = vec3f(5.000e-6) * u.atmosphereParams.w;
  let extinction = betaR + betaM;
  let mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  let phaseR = 0.0596831 * (1.0 + mu * mu);
  let g = 0.76;
  let phaseM = 0.0795775 * ((1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 0.001), 1.5));

  let stepLen = path / 12.0;
  var transView = vec3f(1.0);
  var scatter = vec3f(0.0);
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (pathStart + path * fi);
    let density = atmosphereDensity(samplePos, scaleHeight);
    let segmentTransmittance = exp(-extinction * density * stepLen);
    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    if (odSun >= 0.0) {
      let transSun = exp(-extinction * odSun);
      let scatterCoeff = betaR * phaseR + betaM * phaseM;
      // Exact constant-source integration within this density sample. This
      // avoids left-endpoint over-scattering on optically thick segments.
      let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance);
      scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);
    }
    transView = transView * segmentTransmittance;
  }
  let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);
  return vec4f(scatter, alpha);
}

@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 8u) { return; }
  let heights = array<f32,4>(64.0,2048.0,30000.0,120000.0);
  let origin = vec3f(0,heights[gid.x % 4u],0);
  let rd = normalize(vec3f(0.4,1.0,0.2));
  u.atmosphereParams = vec4f(1.0,0.00465,1.0,1.0);
  u.atmosphereColor = vec4f(1,0,0,0);
  u.sunDirIntensity = vec4f(normalize(vec3f(0.5,select(1.0,-0.1,gid.x >= 4u),0.2)),36.0);
  if (gid.x == 7u) { u.atmosphereParams.z = 0.0; }
  camera = origin;
  let reference = integrateAtmosphereSegment(rd,-1.0,true);
  camera = vec3f(12000,50000,0);
  let actual = integrateAtmosphereSegmentAt(origin,rd,-1.0,true);
  let legacyShifted = integrateAtmosphereSegment(rd,-1.0,true);
  camera = vec3f(-8000,80000,5000);
  let actualShifted = integrateAtmosphereSegmentAt(origin,rd,-1.0,true);
  results[gid.x*4u] = reference;
  results[gid.x*4u+1u] = actual;
  results[gid.x*4u+2u] = legacyShifted;
  results[gid.x*4u+3u] = actualShifted;
}
