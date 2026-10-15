/**
 * Bounded shared geometry-only water secondary expansion.
 * Shared by production staged transport and its diagnostic views.
 * Depends on existing Hit, traceOpaqueSceneEx, queryWaterSurface,
 * waterLocal / waterLocalDirection, and waterSurface IOR/radius slots.
 */

export const WATER_SECONDARY_BIAS = 1e-5;
// Same distance accuracy as the shared geometric surface root, in local meters.
export const WATER_SECONDARY_PATH_TOLERANCE = 0.0005;

export const WATER_SECONDARY_STATUS = Object.freeze({
  INACTIVE: 0,
  OPAQUE: 1,
  SKY: 2,
  EXHAUSTED: 3,
  UNSUPPORTED: 4,
});

/** Injected checked root-query statuses (mirrors WATER_SURFACE_* in ray-water). */
export const WATER_SURFACE_QUERY_STATUS = Object.freeze({
  HIT: 1,
  MISS: 2,
  EXHAUSTED: 3,
  INVALID: 4,
});

/** Pure event kinds from selectWaterSecondarySurfaceEvent. */
export const WATER_SECONDARY_EVENT = Object.freeze({
  MISS: 0,
  OPAQUE: 1,
  WAVE: 2,
  RADIAL: 3,
  EXHAUSTED: 4,
  INVALID: 5,
});

const S = WATER_SECONDARY_STATUS;
const QS = WATER_SURFACE_QUERY_STATUS;
const E = WATER_SECONDARY_EVENT;

const floatWord = new DataView(new ArrayBuffer(4));
function nextFloatInDirection(value, direction) {
  value = Math.fround(value);
  if (direction === 0 || !Number.isFinite(value)) return value;
  if (value === 0) {
    floatWord.setUint32(0, direction > 0 ? 1 : 0x80000001, true);
  } else {
    floatWord.setFloat32(0, value, true);
    const bits = floatWord.getUint32(0, true);
    floatWord.setUint32(0, bits + ((value > 0) === (direction > 0) ? 1 : -1), true);
  }
  return floatWord.getFloat32(0, true);
}

/** Reference for a verified-side height-field launch; not a root-search replacement. */
export function waterSecondaryLaunch({ interfacePos, inWater, up = [0, 1, 0],
  localOf = p => p, heightAt = () => 0, bias = WATER_SECONDARY_BIAS }) {
  if (!Array.isArray(interfacePos) || interfacePos.length !== 3 || !interfacePos.every(Number.isFinite)
    || !Array.isArray(up) || up.length !== 3 || !up.every(Number.isFinite)
    || Math.abs(Math.hypot(...up) - 1) > 1e-4 || typeof inWater !== 'boolean'
    || typeof localOf !== 'function' || typeof heightAt !== 'function' || !(bias > 0) || !Number.isFinite(bias)) {
    throw new RangeError('waterSecondaryLaunch requires a finite interface, unit up and surface callbacks');
  }
  const side = inWater ? -1 : 1;
  let point = interfacePos.map(Math.fround);
  let clearance = bias;
  for (let attempt = 0; attempt < 4; attempt++) {
    const local = localOf(point).map(Math.fround);
    const height = Math.fround(heightAt(local[0], local[2]));
    if (![...local, height].every(Number.isFinite)) return { position: point, valid: false };
    const residual = Math.fround(local[1] - height);
    point = point.map((v, i) => Math.fround(v - Math.fround(up[i] * residual)));
    const direction = up.map(v => side * v);
    const candidate = point.map((v, i) => nextFloatInDirection(Math.fround(v + Math.fround(direction[i] * clearance)), direction[i]));
    const sample = localOf(candidate).map(Math.fround);
    const candidateHeight = Math.fround(heightAt(sample[0], sample[2]));
    const candidateResidual = Math.fround(sample[1] - candidateHeight);
    if ([...sample, candidateHeight].every(Number.isFinite) && side * candidateResidual > 0) {
      return { position: candidate, valid: true };
    }
    point = candidate;
    clearance *= 2;
  }
  return { position: point, valid: false };
}

const flatWaterField = () => [0, 0, 0];

/** Recover skipped water travel on the launched ray, excluding reprojection. */
export function waterSecondaryLaunchAdvance({ position, direction, inWater,
  localOf = p => p, localDirectionOf = p => p,
  heightAndGradientAt = flatWaterField,
  heightCurvatureBound = heightAndGradientAt === flatWaterField ? 0 : undefined,
  lakeRadius = Infinity }) {
  if (!inWater) return { waterAdvanceM: 0, valid: true };
  const o = localOf(position);
  const d = localDirectionOf(direction);
  const initialWave = heightAndGradientAt(o[0], o[2]);
  const initialDerivative = d[1] - initialWave[1] * d[0] - initialWave[2] * d[2];
  const curvature = heightCurvatureBound * (d[0] ** 2 + d[2] ** 2);
  if (!(heightCurvatureBound >= 0) || !Number.isFinite(curvature)
    || !(Math.hypot(o[0], o[2]) < lakeRadius) || !(o[1] < initialWave[0])) {
    return { waterAdvanceM: 0, valid: false };
  }
  let t = 0;
  for (let i = 0; i < 4; i++) {
    const p = o.map((v, k) => v - d[k] * t);
    const wave = heightAndGradientAt(p[0], p[2]);
    const residual = p[1] - wave[0];
    const derivative = d[1] - wave[1] * d[0] - wave[2] * d[2];
    if (![...p, ...wave, derivative, t].every(Number.isFinite) || derivative >= -1e-7) break;
    const correction = residual / derivative;
    const candidateT = t + correction;
    if (candidateT >= 0 && Math.abs(correction) <= WATER_SECONDARY_PATH_TOLERANCE) {
      const candidate = o.map((v, k) => v - d[k] * candidateT);
      const admitted = Math.hypot(p[0], p[2]) < lakeRadius
        && Math.hypot(candidate[0], candidate[2]) < lakeRadius
        && initialDerivative + curvature * (candidateT + WATER_SECONDARY_PATH_TOLERANCE) < -1e-7;
      return { waterAdvanceM: admitted ? candidateT : 0, valid: admitted };
    }
    t += correction;
    if (!(t >= 0) || !Number.isFinite(t)) break;
  }
  return { waterAdvanceM: 0, valid: false };
}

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
 * Pure checked-status event selection for secondary consumers.
 * Injected surfaceStatus is independent of expandWaterSecondaryGeometry's legacy API.
 * EXHAUSTED admits opaque/radial only when strictly before unresolvedLo; else exhausted.
 * INVALID never collapses to miss/sky. HIT/MISS keep opaque exact-tie precedence.
 */
export function selectWaterSecondarySurfaceEvent({
  surfaceStatus,
  waveT = -1,
  unresolvedLo = 0,
  opaqueT = -1,
  radialT = -1,
} = {}) {
  if (surfaceStatus === QS.INVALID
    || (surfaceStatus !== QS.HIT && surfaceStatus !== QS.MISS && surfaceStatus !== QS.EXHAUSTED)) {
    return Object.freeze({ kind: E.INVALID, t: -1 });
  }
  if ((surfaceStatus === QS.HIT && (!Number.isFinite(waveT) || !(waveT > 0)))
    || (surfaceStatus === QS.EXHAUSTED && (!Number.isFinite(unresolvedLo) || unresolvedLo < 0))) {
    return Object.freeze({ kind: E.INVALID, t: -1 });
  }
  const opaqueValid = opaqueT >= 0;
  const radialValid = radialT > 0;
  if (surfaceStatus === QS.EXHAUSTED) {
    let bestKind = E.EXHAUSTED;
    let bestT = Number.POSITIVE_INFINITY;
    if (opaqueValid && opaqueT < unresolvedLo) {
      bestKind = E.OPAQUE;
      bestT = opaqueT;
    }
    if (radialValid && radialT < unresolvedLo && radialT < bestT) {
      bestKind = E.RADIAL;
      bestT = radialT;
    }
    return Object.freeze({
      kind: bestKind,
      t: bestKind === E.EXHAUSTED ? -1 : bestT,
    });
  }
  const waveValid = surfaceStatus === QS.HIT && waveT > 0;
  let bestKind = E.MISS;
  let bestT = 1e30;
  if (opaqueValid) {
    bestKind = E.OPAQUE;
    bestT = opaqueT;
  }
  if (waveValid && waveT < bestT) {
    bestKind = E.WAVE;
    bestT = waveT;
  }
  if (waveValid && waveT === bestT && bestKind !== E.OPAQUE) {
    bestKind = E.WAVE;
  }
  if (radialValid && radialT < bestT) {
    bestKind = E.RADIAL;
    bestT = radialT;
  }
  return Object.freeze({
    kind: bestKind,
    t: bestKind === E.MISS ? -1 : bestT,
  });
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

fn waterSecondaryNextFloat(value: f32, direction: f32) -> f32 {
  if (direction == 0.0) { return value; }
  if (value == 0.0) {
    return bitcast<f32>(select(0x80000001u, 1u, direction > 0.0));
  }
  let bits = bitcast<u32>(value);
  if ((value > 0.0) == (direction > 0.0)) { return bitcast<f32>(bits + 1u); }
  return bitcast<f32>(bits - 1u);
}

// Height-field up is the projection direction. Outward rounding makes the
// displacement representable; the actual field sign, not a guessed epsilon,
// admits the launch. w=0 is an explicit unsupported launch, never a sky miss.
fn waterSecondaryLaunch(interfacePos: vec3f, inWater: bool) -> vec4f {
  let side = select(1.0, -1.0, inWater);
  let direction = waterUp() * side;
  var point = interfacePos;
  var clearance = WATER_SEC_BIAS;
  for (var attempt = 0u; attempt < 4u; attempt++) {
    let local = waterLocal(point);
    let height = waterSurface[3] + waterWaveSample(local.xz).x;
    let residual = local.y - height;
    point = point - waterUp() * residual;
    let shifted = point + direction * clearance;
    let candidate = vec3f(waterSecondaryNextFloat(shifted.x, direction.x),
      waterSecondaryNextFloat(shifted.y, direction.y), waterSecondaryNextFloat(shifted.z, direction.z));
    let check = waterLocal(candidate);
    let checkHeight = waterSurface[3] + waterWaveSample(check.xz).x;
    if (all(abs(candidate) < vec3f(3.402823466e38)) && side * (check.y - checkHeight) > 0.0) {
      return vec4f(candidate, 1.0);
    }
    point = candidate;
    clearance *= 2.0;
  }
  return vec4f(point, 0.0);
}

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

// Up-directed side admission may shift the ray sideways. Recover its actual
// backward surface crossing in local meters; dot(displacement, rd) is not travel.
// A failed/grazing solve is unsupported, not an invented attenuation distance.
fn waterSecondaryLaunchAdvance(ro: vec3f, rd: vec3f, inWater: bool) -> vec2f {
  if (!inWater) { return vec2f(0.0, 1.0); }
  let o = waterLocal(ro);
  let d = waterLocalDirection(rd);
  let initialWave = waterWaveSample(o.xz);
  let initialDerivative = d.y - dot(initialWave.yz, d.xz);
  let curvature = waterWaveCurvatureBound() * dot(d.xz, d.xz);
  if (!(length(o.xz) < waterSurface[4]) || !(o.y < waterSurface[3] + initialWave.x)) {
    return vec2f(0.0);
  }
  var t = 0.0;
  for (var i = 0u; i < 4u; i++) {
    let p = o - d * t;
    let wave = waterWaveSample(p.xz);
    let residual = p.y - waterSurface[3] - wave.x;
    let derivative = d.y - dot(wave.yz, d.xz);
    if (!(derivative < -1.0e-7) || !(abs(t) < 3.402823466e38)) { break; }
    let correction = residual / derivative;
    let candidateT = t + correction;
    let pathTolerance = waterRootDistanceTolerance();
    if (candidateT >= 0.0 && abs(correction) <= pathTolerance) {
      let candidate = o - d * candidateT;
      // Convex disk endpoints contain the segment. The global curvature bound
      // keeps the backward segment monotone, excluding skipped earlier roots.
      if (length(p.xz) < waterSurface[4]
          && length(candidate.xz) < waterSurface[4]
          && initialDerivative + curvature * (candidateT + pathTolerance) < -1.0e-7) {
        return vec2f(candidateT, 1.0);
      }
      return vec2f(0.0);
    }
    t += correction;
    if (!(t >= 0.0)) { break; }
  }
  return vec2f(0.0);
}

fn waterSecondarySegmentPath(inWater: bool, segmentT: f32, prior: f32, advance: f32) -> f32 {
  if (inWater) { return prior + segmentT + advance; }
  return prior;
}

// Checked root-status event pick shared by initial and child consumers.
// 0 miss, 1 opaque, 2 wave, 3 radial, 4 exhausted terminal, 5 invalid.
// EXHAUSTED: known opaque/radial strictly before unresolved.x may win; else 4.
// INVALID never collapses to miss/sky. HIT/MISS keep opaque exact-tie precedence.
fn waterSecondarySelectSurfaceEvent(status: u32, waveT: f32, unresolvedLo: f32, opaqueT: f32, radialT: f32) -> u32 {
  if (status == WATER_SURFACE_INVALID) { return 5u; }
  if ((status == WATER_SURFACE_HIT && (!waterSurfaceFinite(waveT) || !(waveT > 0.0)))
      || (status == WATER_SURFACE_EXHAUSTED && (!waterSurfaceFinite(unresolvedLo) || unresolvedLo < 0.0))) { return 5u; }
  let opaqueValid = opaqueT >= 0.0;
  let radialValid = radialT > 0.0;
  if (status == WATER_SURFACE_EXHAUSTED) {
    var bestKind = 4u;
    var bestT = 1.0e30;
    if (opaqueValid && opaqueT < unresolvedLo) { bestKind = 1u; bestT = opaqueT; }
    if (radialValid && radialT < unresolvedLo && radialT < bestT) { bestKind = 3u; bestT = radialT; }
    return bestKind;
  }
  if (status != WATER_SURFACE_HIT && status != WATER_SURFACE_MISS) { return 5u; }
  let waveValid = (status == WATER_SURFACE_HIT) && (waveT > 0.0);
  var bestKind = 0u;
  var bestT = 1.0e30;
  if (opaqueValid) { bestKind = 1u; bestT = opaqueT; }
  if (waveValid && waveT < bestT) { bestKind = 2u; bestT = waveT; }
  if (waveValid && waveT == bestT && bestKind != 1u) { bestKind = 2u; }
  if (radialValid && radialT < bestT) { bestKind = 3u; bestT = radialT; }
  return bestKind;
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
  let launch = waterSecondaryLaunch(interfacePos, inWater);
  let ro = launch.xyz;
  if (launch.w < 0.5) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let pathLaunch = waterSecondaryLaunchAdvance(ro, rd, inWater);
  if (pathLaunch.y < 0.5) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let advance = pathLaunch.x;
  if (inWater && waterSecondaryOutsideRadius(ro)) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  let opaque = traceOpaqueSceneEx(ro, rd, 0.0);
  let surface = queryWaterSurface(ro, rd);
  var radialT = -1.0;
  if (inWater) { radialT = waterSecondaryRadialExitT(ro, rd); }
  let bestKind = waterSecondarySelectSurfaceEvent(surface.status, surface.hit.x, surface.unresolved.x, opaque.t, radialT);
  if (bestKind == 5u) {
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_UNSUPPORTED);
  }
  if (bestKind == 4u) {
    // Unresolved interval: keep prior path only. Launch advance is real travel to
    // ro, but fabricating segment attenuation across an unknown root is forbidden.
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), priorWaterPath, weight, WATER_SEC_EXHAUSTED);
  }
  if (bestKind == 1u) {
    return waterSecondaryMakeLeaf(ro, rd, opaque, waterSecondarySegmentPath(inWater, opaque.t, priorWaterPath, advance), weight, WATER_SEC_OPAQUE);
  }
  if (bestKind == 2u) {
    // Budget: one wave already consumed on the parent secondary ray — never shade through.
    return waterSecondaryMakeLeaf(ro, rd, waterSecondaryWaveHit(surface.hit.x, surface.hit.yzw), waterSecondarySegmentPath(inWater, surface.hit.x, priorWaterPath, advance), weight, WATER_SEC_EXHAUSTED);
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
  let launch = waterSecondaryLaunch(interfacePos, inWater);
  let ro = launch.xyz;
  if (launch.w < 0.5) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let pathLaunch = waterSecondaryLaunchAdvance(ro, rd, inWater);
  if (pathLaunch.y < 0.5) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let advance = pathLaunch.x;
  if (inWater && waterSecondaryOutsideRadius(ro)) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  let opaque = traceOpaqueSceneEx(ro, rd, 0.0);
  let surface = queryWaterSurface(ro, rd);
  var radialT = -1.0;
  if (inWater) { radialT = waterSecondaryRadialExitT(ro, rd); }
  let bestKind = waterSecondarySelectSurfaceEvent(surface.status, surface.hit.x, surface.unresolved.x, opaque.t, radialT);

  if (bestKind == 5u) {
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_UNSUPPORTED);
    return out;
  }
  if (bestKind == 4u) {
    // Same prior-only policy as the child: no fabricated path across unresolved roots.
    out.leaves[0] = waterSecondaryMakeLeaf(ro, rd, waterSecondaryEmptyHit(), 0.0, 1.0, WATER_SEC_EXHAUSTED);
    return out;
  }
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

  let pos = ro + rd * surface.hit.x;
  let prior = waterSecondarySegmentPath(inWater, surface.hit.x, 0.0, advance);
  let ior = waterSurface[6];
  var reflectDir = vec3f(0.0);
  var transmitDir = vec3f(0.0);
  var fresnel = 1.0;
  var exiting = false;
  let hasTransmit = waterSecondaryDielectric(rd, surface.hit.yzw, ior, &reflectDir, &transmitDir, &fresnel, &exiting);
  out.leaves[0] = waterSecondaryResolveChild(pos, reflectDir, exiting, prior, fresnel);
  if (hasTransmit) {
    out.leaves[1] = waterSecondaryResolveChild(pos, transmitDir, !exiting, prior, 1.0 - fresnel);
  }
  return out;
}
`;
}
