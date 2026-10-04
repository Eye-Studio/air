/**
 * Bounded shared geometry-only water secondary expansion.
 * Not wired into production ray-water / staged builders (coordinator owns ABI).
 * Depends on existing Hit, traceOpaqueSceneEx, intersectWaterSurface,
 * waterLocal / waterLocalDirection, and waterSurface IOR/radius slots.
 */

export const WATER_SECONDARY_BIAS = 1e-5;

export const WATER_SECONDARY_STATUS = Object.freeze({
  INACTIVE: 0,
  OPAQUE: 1,
  SKY: 2,
  EXHAUSTED: 3,
  UNSUPPORTED: 4,
});

const S = WATER_SECONDARY_STATUS;

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function normalize3(a) {
  const len = Math.hypot(a[0], a[1], a[2]);
  if (!(len > 0) || !Number.isFinite(len)) return null;
  return [a[0] / len, a[1] / len, a[2] / len];
}

function reflect3(rd, n) {
  const d = 2 * dot3(rd, n);
  return sub3(rd, scale3(n, d));
}

/** Exact dielectric Fresnel (rs/rp average) + Snell; transmitDir null on TIR. */
export function waterSecondaryDielectric(rd, geometricNormal, ior) {
  if (![...rd, ...geometricNormal, ior].every(Number.isFinite) || !(ior > 0)) {
    throw new RangeError('waterSecondaryDielectric requires finite rd/normal and positive ior');
  }
  const rdN = normalize3(rd);
  let n = normalize3(geometricNormal);
  if (!rdN || !n) throw new RangeError('waterSecondaryDielectric requires nonzero rd/normal');
  const exiting = dot3(rdN, n) > 0;
  if (exiting) n = scale3(n, -1);
  const eta = exiting ? ior : 1 / ior;
  const cosI = Math.min(1, Math.max(0, -dot3(rdN, n)));
  const sinT2 = eta * eta * (1 - cosI * cosI);
  const reflectDir = normalize3(reflect3(rdN, n));
  if (!reflectDir) throw new RangeError('reflection direction collapsed');
  if (!(sinT2 < 1)) {
    return Object.freeze({
      exiting,
      fresnel: 1,
      tir: true,
      reflectDir,
      transmitDir: null,
      cosI,
      eta,
    });
  }
  const cosT = Math.sqrt(Math.max(0, 1 - sinT2));
  const ni = exiting ? ior : 1;
  const nt = exiting ? 1 : ior;
  const rs = (ni * cosI - nt * cosT) / Math.max(ni * cosI + nt * cosT, 1e-6);
  const rp = (nt * cosI - ni * cosT) / Math.max(nt * cosI + ni * cosT, 1e-6);
  const fresnel = Math.min(1, Math.max(0, 0.5 * (rs * rs + rp * rp)));
  const transmitDir = normalize3(add3(scale3(rdN, eta), scale3(n, eta * cosI - cosT)));
  if (!transmitDir) throw new RangeError('transmission direction collapsed');
  return Object.freeze({
    exiting,
    fresnel,
    tir: false,
    reflectDir,
    transmitDir,
    cosI,
    eta,
  });
}

/**
 * Positive local-frame radial exit parameter, or -1 if none ahead.
 * Documents reject: not a cylindrical dielectric — callers mark unsupported-domain.
 */
export function waterSecondaryRadialExitT(localO, localD, radius, minT = WATER_SECONDARY_BIAS) {
  if (![...localO, ...localD, radius, minT].every(Number.isFinite) || !(radius > 0)) {
    throw new RangeError('waterSecondaryRadialExitT requires finite local ray and positive radius');
  }
  const ox = localO[0];
  const oz = localO[2];
  const dx = localD[0];
  const dz = localD[2];
  const a = dx * dx + dz * dz;
  const major = Math.max(Math.abs(ox), Math.abs(oz));
  const minor = Math.min(Math.abs(ox), Math.abs(oz));
  const c = (major - radius) * (major + radius) + minor * minor;
  if (a < 1e-12) {
    return -1;
  }
  const b = ox * dx + oz * dz;
  const disc = b * b - a * c;
  if (disc < 0) return -1;
  const root = Math.sqrt(disc);
  const q = -b - (b >= 0 ? root : -root);
  let t0;
  let t1;
  if (Math.abs(q) < 1e-12) {
    t0 = t1 = -b / a;
  } else {
    t0 = Math.min(q / a, c / q);
    t1 = Math.max(q / a, c / q);
  }
  // Inside: far root is the forward exit. Outside: no invented entry wall.
  if (c > 0) return -1;
  return t1 > minT ? t1 : -1;
}

export function waterSecondarySegmentPath(inWater, segmentT, bias = WATER_SECONDARY_BIAS, prior = 0) {
  if (![segmentT, bias, prior].every(Number.isFinite) || segmentT < 0 || bias < 0 || prior < 0) {
    throw new RangeError('waterSecondarySegmentPath requires nonnegative finite meters');
  }
  return prior + (inWater ? segmentT + bias : 0);
}

function inactiveLeaf() {
  return {
    ro: [0, 0, 0],
    rd: [0, 0, 0],
    hitT: -1,
    hitNormal: [0, 0, 0],
    hitIsWater: false,
    waterPath: 0,
    weight: 0,
    status: S.INACTIVE,
  };
}

function pickNearest(opaqueT, waveT, radialT) {
  const events = [];
  if (opaqueT >= 0) events.push({ kind: 'opaque', t: opaqueT });
  if (waveT >= 0) events.push({ kind: 'wave', t: waveT });
  if (radialT >= 0) events.push({ kind: 'radial', t: radialT });
  if (!events.length) return { kind: 'miss', t: -1 };
  events.sort((a, b) => {
    if (a.t !== b.t) return a.t - b.t;
    const rank = { opaque: 0, wave: 1, radial: 2 };
    return rank[a.kind] - rank[b.kind];
  });
  return events[0];
}

/**
 * Pure JS geometry expansion oracle. Inject opaque/wave hits in the biased frame.
 * `localOf(p)` / `localDir(d)` map world→water local; radius from packet slot 4.
 */
export function expandWaterSecondaryGeometry({
  interfacePos,
  rd,
  inWater,
  ior,
  radius,
  opaqueT = -1,
  opaqueNormal = [0, 1, 0],
  waveT = -1,
  waveNormal = [0, 1, 0],
  childOpaqueT = -1,
  childOpaqueNormal = [0, 1, 0],
  childWaveT = -1,
  childWaveNormal = [0, 1, 0],
  child2OpaqueT = -1,
  child2OpaqueNormal = [0, 1, 0],
  child2WaveT = -1,
  child2WaveNormal = [0, 1, 0],
  localOf = (p) => p,
  localDir = (d) => d,
  bias = WATER_SECONDARY_BIAS,
} = {}) {
  const vectors = [interfacePos, rd, opaqueNormal, waveNormal,
    childOpaqueNormal, childWaveNormal, child2OpaqueNormal, child2WaveNormal];
  if (vectors.some((v) => !Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) ||
      typeof inWater !== 'boolean' || !Number.isFinite(ior) || ior <= 0 ||
      !Number.isFinite(radius) || radius <= 0 || !Number.isFinite(bias) || bias < 0 ||
      [opaqueT, waveT, childOpaqueT, childWaveT, child2OpaqueT, child2WaveT]
        .some((t) => !Number.isFinite(t) || (t < 0 && t !== -1)) ||
      typeof localOf !== 'function' || typeof localDir !== 'function') {
    throw new RangeError('expandWaterSecondaryGeometry requires valid finite geometry and medium parameters');
  }
  const dir = normalize3(rd);
  if (!dir || !interfacePos.every(Number.isFinite)) {
    throw new RangeError('expandWaterSecondaryGeometry requires finite interface/rd');
  }
  const leaves = [inactiveLeaf(), inactiveLeaf()];
  const ro = add3(interfacePos, scale3(dir, bias));
  const advance = Math.max(0, dot3(sub3(ro, interfacePos), dir));
  const localO = localOf(ro);
  if (inWater && Math.hypot(localO[0], localO[2]) >= radius) {
    leaves[0] = {
      ro, rd: dir, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
      waterPath: 0, weight: 1, status: S.UNSUPPORTED,
    };
    return { leaves };
  }
  const radialT = inWater ? waterSecondaryRadialExitT(localO, localDir(dir), radius, bias) : -1;
  const nearest = pickNearest(opaqueT, waveT, radialT);

  const finishMiss = (leafIndex, weight, priorPath, mediumWater) => {
    if (!mediumWater) {
      leaves[leafIndex] = {
        ro, rd: dir, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
        waterPath: priorPath, weight, status: S.SKY,
      };
      return;
    }
    leaves[leafIndex] = {
      ro, rd: dir, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
      waterPath: priorPath, weight, status: S.UNSUPPORTED,
    };
  };

  if (nearest.kind === 'opaque') {
    leaves[0] = {
      ro, rd: dir, hitT: opaqueT, hitNormal: opaqueNormal, hitIsWater: false,
      waterPath: waterSecondarySegmentPath(inWater, opaqueT, advance, 0),
      weight: 1, status: S.OPAQUE,
    };
    return { leaves };
  }

  if (nearest.kind === 'radial') {
    leaves[0] = {
      ro, rd: dir, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
      waterPath: waterSecondarySegmentPath(inWater, radialT, advance, 0),
      weight: 1, status: S.UNSUPPORTED,
    };
    return { leaves };
  }

  if (nearest.kind === 'miss') {
    finishMiss(0, 1, 0, inWater);
    return { leaves };
  }

  // Exactly one additional wave interface on this supplied secondary ray.
  const pos = add3(ro, scale3(dir, waveT));
  const prior = waterSecondarySegmentPath(inWater, waveT, advance, 0);
  const diel = waterSecondaryDielectric(dir, waveNormal, ior);
  const branches = [{
    direction: diel.reflectDir,
    inWater: diel.exiting,
    weight: diel.fresnel,
    opaqueT: childOpaqueT,
    opaqueNormal: childOpaqueNormal,
    waveT: childWaveT,
    waveNormal: childWaveNormal,
  }];
  if (!diel.tir && diel.transmitDir) {
    branches.push({
      direction: diel.transmitDir,
      inWater: !diel.exiting,
      weight: 1 - diel.fresnel,
      opaqueT: child2OpaqueT,
      opaqueNormal: child2OpaqueNormal,
      waveT: child2WaveT,
      waveNormal: child2WaveNormal,
    });
  }

  for (let i = 0; i < branches.length; i++) {
    const b = branches[i];
    const childRo = add3(pos, scale3(b.direction, bias));
    const childAdvance = Math.max(0, dot3(sub3(childRo, pos), b.direction));
    const childLocal = localOf(childRo);
    if (b.inWater && Math.hypot(childLocal[0], childLocal[2]) >= radius) {
      leaves[i] = {
        ro: childRo, rd: b.direction, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
        waterPath: prior, weight: b.weight, status: S.UNSUPPORTED,
      };
      continue;
    }
    const childRadial = b.inWater ? waterSecondaryRadialExitT(childLocal, localDir(b.direction), radius, bias) : -1;
    const childNearest = pickNearest(b.opaqueT, b.waveT, childRadial);
    if (childNearest.kind === 'opaque') {
      leaves[i] = {
        ro: childRo, rd: b.direction, hitT: b.opaqueT, hitNormal: b.opaqueNormal, hitIsWater: false,
        waterPath: waterSecondarySegmentPath(b.inWater, b.opaqueT, childAdvance, prior),
        weight: b.weight, status: S.OPAQUE,
      };
      continue;
    }
    if (childNearest.kind === 'wave') {
      leaves[i] = {
        ro: childRo, rd: b.direction, hitT: b.waveT, hitNormal: b.waveNormal, hitIsWater: true,
        waterPath: waterSecondarySegmentPath(b.inWater, b.waveT, childAdvance, prior),
        weight: b.weight, status: S.EXHAUSTED,
      };
      continue;
    }
    if (childNearest.kind === 'radial') {
      leaves[i] = {
        ro: childRo, rd: b.direction, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
        waterPath: waterSecondarySegmentPath(b.inWater, childRadial, childAdvance, prior),
        weight: b.weight, status: S.UNSUPPORTED,
      };
      continue;
    }
    if (!b.inWater) {
      leaves[i] = {
        ro: childRo, rd: b.direction, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
        waterPath: prior, weight: b.weight, status: S.SKY,
      };
    } else {
      leaves[i] = {
        ro: childRo, rd: b.direction, hitT: -1, hitNormal: [0, 0, 0], hitIsWater: false,
        waterPath: prior, weight: b.weight, status: S.UNSUPPORTED,
      };
    }
  }
  return { leaves };
}

export function createWaterSecondaryGeometryWGSL() {
  return `
const WATER_SEC_INACTIVE: u32 = 0u;
const WATER_SEC_OPAQUE: u32 = 1u;
const WATER_SEC_SKY: u32 = 2u;
const WATER_SEC_EXHAUSTED: u32 = 3u;
const WATER_SEC_UNSUPPORTED: u32 = 4u;
const WATER_SEC_BIAS: f32 = 1.0e-5;

struct WaterSecondaryLeaf {
  ro: vec3f,
  rd: vec3f,
  hit: Hit,
  waterPath: f32,
  weight: f32,
  status: u32,
}

struct WaterSecondaryExpansion {
  leaves: array<WaterSecondaryLeaf, 2>,
}

fn waterSecondaryEmptyHit() -> Hit {
  var h: Hit;
  h.t = -1.0;
  h.normal = vec3f(0.0);
  h.color = vec3f(0.0);
  h.reflectivity = 0.0;
  h.roughness = 0.0;
  h.emission = 0.0;
  h.isGravityBody = 0.0;
  h.isCharacter = 0.0;
  h.isRing = 0.0;
  h.isWater = 0.0;
  h.uv = vec2f(0.0);
  h.sphereId = -1.0;
  return h;
}

fn waterSecondaryInactiveLeaf() -> WaterSecondaryLeaf {
  var leaf: WaterSecondaryLeaf;
  leaf.ro = vec3f(0.0);
  leaf.rd = vec3f(0.0);
  leaf.hit = waterSecondaryEmptyHit();
  leaf.waterPath = 0.0;
  leaf.weight = 0.0;
  leaf.status = WATER_SEC_INACTIVE;
  return leaf;
}

fn waterSecondaryMakeLeaf(ro: vec3f, rd: vec3f, hit: Hit, waterPath: f32, weight: f32, status: u32) -> WaterSecondaryLeaf {
  var leaf: WaterSecondaryLeaf;
  leaf.ro = ro;
  leaf.rd = rd;
  leaf.hit = hit;
  leaf.waterPath = waterPath;
  leaf.weight = weight;
  leaf.status = status;
  return leaf;
}

fn waterSecondaryWaveHit(t: f32, n: vec3f) -> Hit {
  var h = waterSecondaryEmptyHit();
  h.t = t;
  h.normal = n;
  h.isWater = 1.0;
  return h;
}

// Stable radial exit only — never a cylindrical dielectric interface.
fn waterSecondaryRadialExitT(ro: vec3f, rd: vec3f) -> f32 {
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let radius = waterSurface[4];
  let a = dot(d.xz, d.xz);
  let major = max(abs(o.x), abs(o.z));
  let minor = min(abs(o.x), abs(o.z));
  let c = fma(major - radius, major + radius, minor * minor);
  if (a < 1.0e-12) { return -1.0; }
  if (c > 0.0) { return -1.0; }
  let b = dot(o.xz, d.xz);
  let discriminant = b * b - a * c;
  if (discriminant < 0.0) { return -1.0; }
  let root = sqrt(discriminant);
  let q = -b - select(-root, root, b >= 0.0);
  var tFar: f32;
  if (abs(q) < 1.0e-12) { tFar = -b / a; }
  else { tFar = max(q / a, c / q); }
  if (tFar > WATER_SEC_BIAS) { return tFar; }
  return -1.0;
}

fn waterSecondaryOutsideRadius(p: vec3f) -> bool {
  let local = waterLocal(p);
  return length(local.xz) >= waterSurface[4];
}

// Driver algebra can fold (p + bias) - p back to bias, losing the actual f32
// advance. Adjacent-binade mantissa subtraction retains the rounded endpoints.
fn waterSecondaryRoundedDelta(a: f32, b: f32) -> f32 {
  let aa = bitcast<u32>(a);
  let bb = bitcast<u32>(b);
  let ea = (aa >> 23u) & 255u;
  let eb = (bb >> 23u) & 255u;
  if ((aa & 0x80000000u) == (bb & 0x80000000u)
      && ea > 0u && eb > 0u && ea < 255u && eb < 255u
      && max(ea, eb) - min(ea, eb) <= 1u) {
    let exponent = min(ea, eb);
    let ma = ((aa & 0x7fffffu) | 0x800000u) << (ea - exponent);
    let mb = ((bb & 0x7fffffu) | 0x800000u) << (eb - exponent);
    let delta = ldexp(f32(i32(ma) - i32(mb)), i32(exponent) - 150);
    return select(delta, -delta, (aa & 0x80000000u) != 0u);
  }
  return a - b;
}

fn waterSecondaryAdvance(ro: vec3f, p: vec3f, rd: vec3f) -> f32 {
  return max(0.0, dot(vec3f(waterSecondaryRoundedDelta(ro.x, p.x),
    waterSecondaryRoundedDelta(ro.y, p.y), waterSecondaryRoundedDelta(ro.z, p.z)), rd));
}

fn waterSecondarySegmentPath(inWater: bool, segmentT: f32, prior: f32, advance: f32) -> f32 {
  if (inWater) { return prior + segmentT + advance; }
  return prior;
}

fn waterSecondaryDielectric(rd: vec3f, geometricNormal: vec3f, ior: f32, reflectDir: ptr<function, vec3f>, transmitDir: ptr<function, vec3f>, fresnel: ptr<function, f32>, exiting: ptr<function, bool>) -> bool {
  var n = geometricNormal;
  *exiting = dot(rd, n) > 0.0;
  n = select(n, -n, *exiting);
  let eta = select(1.0 / ior, ior, *exiting);
  let cosI = clamp(-dot(rd, n), 0.0, 1.0);
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  *reflectDir = reflect(rd, n);
  *fresnel = 1.0;
  *transmitDir = *reflectDir;
  if (sinT2 >= 1.0) { return false; }
  let cosT = sqrt(max(0.0, 1.0 - sinT2));
  let ni = select(1.0, ior, *exiting);
  let nt = select(ior, 1.0, *exiting);
  let rs = (ni * cosI - nt * cosT) / max(ni * cosI + nt * cosT, 1.0e-6);
  let rp = (nt * cosI - ni * cosT) / max(nt * cosI + ni * cosT, 1.0e-6);
  *fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
  *transmitDir = normalize(eta * rd + (eta * cosI - cosT) * n);
  return true;
}

fn waterSecondaryResolveChild(interfacePos: vec3f, rd: vec3f, inWater: bool, priorWaterPath: f32, weight: f32) -> WaterSecondaryLeaf {
  let ro = interfacePos + rd * WATER_SEC_BIAS;
  let advance = waterSecondaryAdvance(ro, interfacePos, rd);
  if (inWater && waterSecondaryOutsideRadius(ro)) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let opaque = traceOpaqueSceneEx(ro, rd, 0.0);
  let wave = intersectWaterSurface(ro, rd);
  var radialT = -1.0;
  if (inWater) { radialT = waterSecondaryRadialExitT(ro, rd); }
  let opaqueValid = opaque.t >= 0.0;
  let waveValid = wave.x > 0.0;
  let radialValid = radialT > 0.0;
  var bestKind = 0u; // 0 miss, 1 opaque, 2 wave, 3 radial
  var bestT = 1.0e30;
  if (opaqueValid) { bestKind = 1u; bestT = opaque.t; }
  if (waveValid && wave.x < bestT) { bestKind = 2u; bestT = wave.x; }
  if (waveValid && wave.x == bestT && bestKind != 1u) { bestKind = 2u; }
  if (radialValid && radialT < bestT) { bestKind = 3u; bestT = radialT; }
  if (bestKind == 1u) {
    return waterSecondaryMakeLeaf(ro, rd, opaque, waterSecondarySegmentPath(inWater, opaque.t, priorWaterPath, advance), weight, WATER_SEC_OPAQUE);
  }
  if (bestKind == 2u) {
    // Budget: one wave already consumed on the parent secondary ray — never shade through.
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryWaveHit(wave.x, wave.yzw), waterSecondarySegmentPath(inWater, wave.x, priorWaterPath, advance), weight, WATER_SEC_EXHAUSTED);
  }
  if (bestKind == 3u) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), waterSecondarySegmentPath(inWater, radialT, priorWaterPath, advance), weight, WATER_SEC_UNSUPPORTED);
  }
  if (!inWater) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_SKY);
  }
  return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
}

fn traceWaterSecondaryGeometry(interfacePos: vec3f, rd: vec3f, inWater: bool) -> WaterSecondaryExpansion {
  var out: WaterSecondaryExpansion;
  out.leaves[0] = waterSecondaryInactiveLeaf();
  out.leaves[1] = waterSecondaryInactiveLeaf();
  let ro = interfacePos + rd * WATER_SEC_BIAS;
  let advance = waterSecondaryAdvance(ro, interfacePos, rd);
  if (inWater && waterSecondaryOutsideRadius(ro)) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let opaque = traceOpaqueSceneEx(ro, rd, 0.0);
  let wave = intersectWaterSurface(ro, rd);
  var radialT = -1.0;
  if (inWater) { radialT = waterSecondaryRadialExitT(ro, rd); }
  let opaqueValid = opaque.t >= 0.0;
  let waveValid = wave.x > 0.0;
  let radialValid = radialT > 0.0;
  var bestKind = 0u;
  var bestT = 1.0e30;
  if (opaqueValid) { bestKind = 1u; bestT = opaque.t; }
  if (waveValid && wave.x < bestT) { bestKind = 2u; bestT = wave.x; }
  if (waveValid && wave.x == bestT && bestKind != 1u) { bestKind = 2u; }
  if (radialValid && radialT < bestT) { bestKind = 3u; bestT = radialT; }

  if (bestKind == 1u) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, opaque, waterSecondarySegmentPath(inWater, opaque.t, 0.0, advance), 1.0, WATER_SEC_OPAQUE);
    return out;
  }
  if (bestKind == 3u) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), waterSecondarySegmentPath(inWater, radialT, 0.0, advance), 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  if (bestKind == 0u) {
    if (!inWater) {
      out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_SKY);
    } else {
      out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    }
    return out;
  }

  let pos = ro + rd * wave.x;
  let prior = waterSecondarySegmentPath(inWater, wave.x, 0.0, advance);
  let ior = waterSurface[6];
  var reflectDir = vec3f(0.0);
  var transmitDir = vec3f(0.0);
  var fresnel = 1.0;
  var exiting = false;
  let hasTransmit = waterSecondaryDielectric(rd, wave.yzw, ior, &reflectDir, &transmitDir, &fresnel, &exiting);
  out.leaves[0] = waterSecondaryResolveChild(pos, reflectDir, exiting, prior, fresnel);
  if (hasTransmit) {
    out.leaves[1] = waterSecondaryResolveChild(pos, transmitDir, !exiting, prior, 1.0 - fresnel);
  }
  return out;
}
`;
}
