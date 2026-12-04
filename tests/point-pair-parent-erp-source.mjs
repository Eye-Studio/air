import { PARENT_ERP_CANDIDATE_REVISION } from '../tools/candidates/parent-erp-directional.mjs';
import { specializePointPairReliefSource } from '../tools/candidates/point-pair-relief-source.mjs';

export { PARENT_ERP_CANDIDATE_REVISION };

export const MARKER = '// pointPairParentERPDirectional:schema4-exterior-v1\n';
export const PAIR_MARKER = '// pointPairReliefSource:v3-v4-parent1\n';
export const HARNESS_REVISION = 'rocket-glo30-pair-schema4-first-hit-v1';
export const DEFAULT_DATA_HOST = 'http://localhost:4198';
export const POINT_HTTP_ROOT = '/world-data/terrain-detail/copernicus-point-v1';
export const EXPECTED_PAIR_SCHEMA = 4;
export const RAY_DISTANCE_TOL = 0.05;

export const ROCKET_PAD_PAIR = Object.freeze({
  westX: 2879, eastX: 2880, regionY: 1072,
  padLat: 22.96875, padLon: 0, moatCells: 16,
  overlapCols: 288, colOffset: 225,
});

export function stripParentErpMarkers(source) {
  let text = source;
  for (const m of [MARKER, PAIR_MARKER]) {
    if (text.startsWith(m)) text = text.slice(m.length);
  }
  return text;
}

export const EXTERIOR_ANCHOR = `    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);
    }`;

export const EXTERIOR_REPLACEMENT = `    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
      if (globalRelief[0] == 4.0) {
        let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
        let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
        let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
        if (localERP.x > 0.0) {
          return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
        }
      }
      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);
    }`;

export const MOAT_SLICE_START = '    if (globalRelief[0] == 4.0) {';
export const MOAT_SLICE_END = '      distance = min(distance, cameraDistance);';

export function parentErpHelperForPair(helperBase) {
  return helperBase.replace(
    'if (globalRelief[0] != 3.0 || globalReliefParentVersion() != 1.0',
    'if ((globalRelief[0] != 3.0 && globalRelief[0] != 4.0) || globalReliefParentVersion() != 1.0');
}

export function applyPointPairParentERPDirectionalSource(source, functionRange, { helper } = {}) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || /\bpointPairParentERPDirectional\b/.test(source)) {
    throw Error('Unmodified point-pair parent ERP source and functionRange required');
  }
  if (!source.startsWith(PAIR_MARKER)) throw Error('Point-pair relief specialization required');
  if (PARENT_ERP_CANDIDATE_REVISION !== 'positive-grazing-v3') throw Error('Parent ERP revision drift');
  const body = stripParentErpMarkers(source);
  const traceRange = functionRange(body, 'globalReliefTraceSample');
  if (!traceRange || traceRange.text !== body.slice(traceRange.start, traceRange.end)) {
    throw Error('globalReliefTraceSample range drift');
  }
  if (traceRange.text.split(EXTERIOR_ANCHOR).length !== 2) throw Error('Schema4 exterior anchor drift');
  const moatStart = traceRange.text.indexOf(MOAT_SLICE_START);
  const moatEnd = traceRange.text.indexOf(MOAT_SLICE_END);
  if (moatStart < 0 || moatEnd < 0 || moatEnd <= moatStart) throw Error('Overlap/moat slice drift');
  const moatBefore = traceRange.text.slice(moatStart, moatEnd + MOAT_SLICE_END.length);
  const traceBody = traceRange.text.replace(EXTERIOR_ANCHOR, EXTERIOR_REPLACEMENT);
  const moatAfter = traceBody.slice(moatStart, moatEnd + MOAT_SLICE_END.length);
  if (moatAfter !== moatBefore) throw Error('Overlap/moat branch mutation');
  const helperText = helper ?? '';
  const traceText = helperText + traceBody;
  const out = MARKER + body.slice(0, traceRange.start) + traceText + body.slice(traceRange.end);
  if (/blendERP/.test(out)) throw Error('blendERP leakage');
  return out;
}

export function buildPairReliefWgsl(baseGlobalReliefWgsl, functionRange, variant, helper) {
  const pairBase = specializePointPairReliefSource(baseGlobalReliefWgsl, functionRange);
  if (variant === 'baseline') return pairBase;
  if (variant === 'candidate') {
    if (!helper) throw Error('Parent ERP helper required for candidate relief source');
    return applyPointPairParentERPDirectionalSource(pairBase, functionRange, { helper });
  }
  throw RangeError('Pair relief variant');
}

export function parseParentErpHelperFromModuleSource(moduleText) {
  const helperBase = moduleText.match(/const HELPER = `([\s\S]*?)`;/)[1].replace(/^\n/, '');
  return parentErpHelperForPair(helperBase);
}

/** Instrument march to record max trace.w (ERP admission uses w=1.0 on exterior). */
export function instrumentErpTraceWTracking(reliefWgsl) {
  if (!reliefWgsl.includes('fn intersectGlobalReliefDistance(')) throw Error('Relief intersect missing');
  let code = reliefWgsl.replace(
    'fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {',
    'var<private> harnessMaxErpTraceW: f32;\nfn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {\n  harnessMaxErpTraceW = 0.0;');
  code = code.replaceAll(
    'var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);',
    'var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);\n  harnessMaxErpTraceW = max(harnessMaxErpTraceW, trace.w);');
  code = code.replaceAll(
    'let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);',
    'let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);\n    harnessMaxErpTraceW = max(harnessMaxErpTraceW, nextTrace.w);');
  return code;
}

export function wrapParentErpHarnessWgsl(reliefWgsl, { trackErpW = false } = {}) {
  const body = trackErpW ? instrumentErpTraceWTracking(reliefWgsl) : reliefWgsl;
  const erpRead = trackErpW ? 'harnessMaxErpTraceW' : '0.0';
  return `@group(0) @binding(2) var<uniform> frame: vec4f;
@group(0) @binding(3) var<uniform> sunDir: vec4f;
fn uGravityBodyRadius()->f32 { return 6371000.0; }
fn uCameraHeight()->f32 { return frame.w; }
fn uCamPos()->vec3f { return vec3f(0.0); }
fn uBodyCenter()->vec3f { return frame.xyz; }
%%SHELL%%
${body}
struct RayCase { origin: vec4f, direction: vec4f }
@group(0) @binding(0) var<storage, read> cases: array<RayCase>;
@group(0) @binding(1) var<storage, read_write> results: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&cases)) { return; }
  let ro = cases[id.x].origin.xyz;
  let rd = cases[id.x].direction.xyz;
  let hitT = intersectGlobalReliefDistance(ro, rd, 0.01, 40000.0);
  var solar = 1.0;
  if (hitT >= 0.0) {
    let pos = ro + rd * hitT;
    let n = globalReliefNormal(pos);
    let shadowT = intersectGlobalReliefDistance(pos + n * 0.025 + sunDir.xyz * 0.002, sunDir.xyz, 0.01, 50000.0);
    if (shadowT > 0.0) { solar = 0.0; }
  }
  results[id.x] = vec4f(hitT, solar, ${erpRead}, 0.0);
}`;
}

const R_BODY = 6371000;
const f32 = x => Math.fround(x);

export function exteriorPairDistance(actorBroad, cameraBroad) {
  let distance = actorBroad;
  const cameraDistance = cameraBroad;
  distance = Math.min(distance, cameraDistance);
  return { distance, cameraDistance };
}

export function schema4ExteriorSample(version, actorBroad, cameraBroad, erpOracle) {
  const { distance } = exteriorPairDistance(actorBroad, cameraBroad);
  if (!(distance > 1)) throw Error('exterior precondition');
  const parentBound = 8;
  if (version === 4 && erpOracle) {
    const erp = erpOracle(distance);
    if (erp[0] > 0) {
      return {
        bound: Math.min(parentBound, erp[0]), reach: Math.min(distance, erp[1]), w: 1, mode: 'erp',
      };
    }
  }
  return { bound: parentBound, reach: distance, w: 0, mode: 'fallback' };
}

export function parentERPDirectionalTraceOracle(packet, hooks, pos, rd, ll, field, parentBound, tangentSpeed, pointDistance) {
  const invalid = [-1, 0];
  const version = packet[0];
  if ((version !== 3 && version !== 4) || hooks.parentVersion() !== 1 || packet[9] <= 0 || packet[10] !== 602) {
    return invalid;
  }
  const rdLen = Math.hypot(rd[0], rd[1], rd[2]);
  if (!(rdLen > 1e-12 && rdLen < 1e20 && field > 0.05 && field < 1e20
      && parentBound >= 1 && parentBound <= 10000 && pointDistance > 1)) return invalid;
  const direction = hooks.direction(pos);
  const dot = direction[0] * rd[0] + direction[1] * rd[1] + direction[2] * rd[2];
  if (!(Math.abs(direction[1]) < 0.999999) || Math.abs(dot) > 0.05 * rdLen) return invalid;
  const rate = Math.min(parentBound * rdLen,
    rdLen + Math.sqrt(Math.max(0, parentBound * parentBound - 1)) * tangentSpeed);
  if (!(rate > 0 && rate < 1e20)) return invalid;
  const coordinate = hooks.fineCoordinate(ll[0], ll[1]).map(c => f32(c * 60 + 0.5));
  if (coordinate.some(c => Math.abs(c) >= 1e6)) return invalid;
  const lower = coordinate.map((c, i) => Math.floor(c) - 1);
  const upper = lower.map((c, i) => c + 3);
  if (lower.some((c, i) => c < 30.5 || upper[i] > 570.5)) return invalid;
  const first = lower.map(Math.floor);
  const data = packet[9] | 0;
  if (data >= packet.length || 602 * 602 > packet.length - data) return invalid;
  const cellsPerRadian = f32(60 * 57.29577951308232);
  const span = upper.map((u, i) => f32((u - lower[i]) / cellsPerRadian));
  const latitude = f32(ll[0] * Math.PI / 180);
  const cosine = f32(Math.max(0, Math.cos(Math.abs(latitude) + span[1]) - 1e-5));
  const radius = f32((R_BODY + packet[4] - 4) * 0.9999);
  const outer = f32((R_BODY + packet[5] + 4) * 1.0001);
  if (!(radius > 0 && outer >= radius && outer < 1e20 && cosine > 1e-6)) return invalid;
  const edge = lower.map((l, i) => f32((coordinate[i] - l) / cellsPerRadian))
    .map((e, i) => f32(Math.min(e, (upper[i] - coordinate[i]) / cellsPerRadian)));
  const localReach = f32(radius * Math.min(Math.sin(edge[1]), cosine * Math.sin(edge[0])) - 2);
  const reach = f32(Math.min(pointDistance, localReach));
  const safeDistance = f32(Math.abs(field) / rate * rdLen);
  if (!(reach > 1 && reach > safeDistance)) return invalid;
  let dx = [1e30, -1e30];
  let dy = [1e30, -1e30];
  let previous = [0, 0, 0, 0];
  for (let y = 0; y < 4; y++) {
    const at = data + (first[1] + y) * 602 + first[0];
    const row = hooks.pointVector(at);
    if (row.some(v => v < -12000 || v > 10000)) return invalid;
    const deltaX = [row[1] - row[0], row[2] - row[1], row[3] - row[2]];
    dx = [Math.min(dx[0], ...deltaX), Math.max(dx[1], ...deltaX)];
    if (y > 0) {
      const delta = row.map((v, i) => v - previous[i]);
      dy = [Math.min(dy[0], ...delta), Math.max(dy[1], ...delta)];
    }
    previous = row;
  }
  const east = hooks.east(direction);
  const north = hooks.north(direction, east);
  const cosMin = f32(Math.max(1e-6, Math.cos(Math.abs(latitude) + span[1]) - 1e-5));
  const cosMax = f32(Math.min(1, Math.cos(Math.max(0, Math.abs(latitude) - span[1])) + 1e-5));
  const eastSpeed = hooks.intervalProduct(
    [dotRd(east, rd) - span[0] * rdLen, dotRd(east, rd) + span[0] * rdLen],
    [1 / (outer * cosMax), 1 / (radius * cosMin)]);
  const northSpeed = hooks.intervalProduct(
    [dotRd(north, rd) - (span[0] + span[1]) * rdLen, dotRd(north, rd) + (span[0] + span[1]) * rdLen],
    [1 / outer, 1 / radius]);
  const longitudeRate = hooks.intervalProduct(dx.map(d => f32(d * cellsPerRadian)), eastSpeed);
  const latitudeRate = hooks.intervalProduct([f32(dy[1] * -cellsPerRadian), f32(dy[0] * -cellsPerRadian)], northSpeed);
  const radialRate = [dotRd(direction, rd) - (span[0] + span[1]) * rdLen, dotRd(direction, rd) + (span[0] + span[1]) * rdLen];
  const derivative = [radialRate[0] - longitudeRate[1] - latitudeRate[1],
    radialRate[1] - longitudeRate[0] - latitudeRate[0]];
  const bound = f32((Math.max(Math.abs(derivative[0]), Math.abs(derivative[1])) * 1.001 + 0.0001 * rdLen) / rdLen);
  if (!(bound > 0 && bound < 10000 && bound * rdLen < rate)) return invalid;
  return [bound, reach];
}

function dotRd(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

export function rocketPadRayBank(R, RAD = Math.PI / 180) {
  const { padLat, padLon } = ROCKET_PAD_PAIR;
  const position = (lat, lon, r) => [
    r * Math.cos(lat * RAD) * Math.sin(lon * RAD),
    r * Math.sin(lat * RAD),
    r * Math.cos(lat * RAD) * Math.cos(lon * RAD),
  ];
  const radialRay = (lat, lon, altitude) => {
    const origin = position(lat, lon, R + altitude);
    const direction = origin.map(v => -v);
    const len = Math.hypot(...direction);
    return { id: `${lat},${lon},${altitude}`, origin, direction: direction.map(v => Math.fround(v / len)) };
  };
  return [
    radialRay(padLat, padLon, 800),
    radialRay(padLat, -0.05, 1200),
    radialRay(padLat, 0.06, 600),
    radialRay(23.01, 0.02, 500),
    radialRay(padLat, -0.12, 1500),
    radialRay(padLat, 0.11, 900),
    radialRay(23.02, -0.04, 700),
    radialRay(22.93, 0.03, 650),
  ];
}

export function summarizeHarnessAb(baseline, candidate, { distanceTol = RAY_DISTANCE_TOL } = {}) {
  const n = baseline.length / 4;
  const rows = [];
  let hitMismatches = 0;
  let distanceMax = 0;
  let solarMismatches = 0;
  let erpAdmittedRays = 0;
  for (let i = 0; i < n; i++) {
    const bHit = baseline[i * 4];
    const cHit = candidate[i * 4];
    const bMiss = bHit < 0;
    const cMiss = cHit < 0;
    const bSolar = baseline[i * 4 + 1];
    const cSolar = candidate[i * 4 + 1];
    const erpW = candidate[i * 4 + 2];
    if (erpW > 0.5) erpAdmittedRays++;
    let hitOk = true;
    if (bMiss !== cMiss) {
      hitMismatches++;
      hitOk = false;
    } else if (!bMiss) {
      const err = Math.abs(bHit - cHit);
      distanceMax = Math.max(distanceMax, err);
      if (err > distanceTol) hitMismatches++;
      hitOk = err <= distanceTol;
    }
    if (Math.abs(bSolar - cSolar) > 1e-6) solarMismatches++;
    rows.push({ index: i, baselineHit: bHit, candidateHit: cHit, hitOk,
      baselineSolar: bSolar, candidateSolar: cSolar, erpTraceW: erpW });
  }
  const erpExercised = erpAdmittedRays > 0;
  let status = 'PASS';
  if (hitMismatches > 0 || solarMismatches > 0) status = 'FAIL';
  else if (!erpExercised) status = 'INCONCLUSIVE';
  return { status, rays: n, hitMismatches, distanceMax, solarMismatches, erpAdmittedRays, erpExercised, rows };
}