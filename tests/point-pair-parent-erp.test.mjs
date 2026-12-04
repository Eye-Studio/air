import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializePointPairReliefSource } from '../tools/candidates/point-pair-relief-source.mjs';
import { applyParentERPDirectionalSource, PARENT_ERP_CANDIDATE_REVISION } from '../tools/candidates/parent-erp-directional.mjs';

const MARKER = '// pointPairParentERPDirectional:schema4-exterior-v1\n';
const PAIR_MARKER = '// pointPairReliefSource:v3-v4-parent1\n';
const parentErpModule = readFileSync(new URL('../tools/candidates/parent-erp-directional.mjs', import.meta.url), 'utf8');
const HELPER_BASE = parentErpModule.match(/const HELPER = `([\s\S]*?)`;/)[1].replace(/^\n/, '');
const HELPER = HELPER_BASE.replace(
  'if (globalRelief[0] != 3.0 || globalReliefParentVersion() != 1.0',
  'if ((globalRelief[0] != 3.0 && globalRelief[0] != 4.0) || globalReliefParentVersion() != 1.0');
const EXTERIOR_ANCHOR = `    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);
    }`;
const EXTERIOR_REPLACEMENT = `    if (distance > 1.0) {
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
const MOAT_SLICE_START = '    if (globalRelief[0] == 4.0) {';
const MOAT_SLICE_END = '      distance = min(distance, cameraDistance);';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const pairBase = () => specializePointPairReliefSource(ray.createGlobalReliefWGSL(), range);
const stripMarkers = s => {
  let text = s;
  for (const m of [MARKER, PAIR_MARKER]) {
    if (text.startsWith(m)) text = text.slice(m.length);
  }
  return text;
};
const fn = (s, n) => range(stripMarkers(s), n).text;

export function applyPointPairParentERPDirectionalSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || /\bpointPairParentERPDirectional\b/.test(source)) {
    throw Error('Unmodified point-pair parent ERP source and functionRange required');
  }
  if (!source.startsWith(PAIR_MARKER)) throw Error('Point-pair relief specialization required');
  if (PARENT_ERP_CANDIDATE_REVISION !== 'positive-grazing-v3') throw Error('Parent ERP revision drift');
  const body = stripMarkers(source);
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
  const traceText = HELPER + traceBody;
  const out = MARKER + body.slice(0, traceRange.start) + traceText + body.slice(traceRange.end);
  assert.doesNotMatch(out, /blendERP/);
  return out;
}

const f32 = x => Math.fround(x);
const R_BODY = 6371000;

/** JS mirror of parentERPDirectionalTrace for deterministic QA (not a WGSL certificate). */
function parentERPDirectionalTraceOracle(packet, hooks, pos, rd, ll, field, parentBound, tangentSpeed, pointDistance) {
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

function exteriorPairDistance(actorBroad, cameraBroad) {
  let distance = actorBroad;
  let cameraDistance = cameraBroad;
  distance = Math.min(distance, cameraDistance);
  return { distance, cameraDistance };
}

function schema4ExteriorSample(version, actorBroad, cameraBroad, erpOracle) {
  const { distance } = exteriorPairDistance(actorBroad, cameraBroad);
  assert.ok(distance > 1, 'exterior precondition');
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

test('test-only transform: schema4 exterior ERP only; overlap/moat and unrelated functions untouched', () => {
  const specialized = pairBase();
  const changed = applyPointPairParentERPDirectionalSource(specialized, range);
  assert.match(changed, /pointPairParentERPDirectional:schema4-exterior-v1/);
  const trace = fn(changed, 'globalReliefTraceSample');
  const canonical = fn(specialized, 'globalReliefTraceSample');
  assert.equal(trace.split(EXTERIOR_REPLACEMENT).length, 2);
  assert.match(trace, /if \(globalRelief\[0\] == 4\.0\) \{[\s\S]*parentERPDirectionalTrace/);
  assert.equal(trace.slice(trace.indexOf(MOAT_SLICE_START),
    trace.indexOf(MOAT_SLICE_END) + MOAT_SLICE_END.length),
  canonical.slice(canonical.indexOf(MOAT_SLICE_START),
    canonical.indexOf(MOAT_SLICE_END) + MOAT_SLICE_END.length));
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'globalReliefPointActorMask',
    'intersectGlobalReliefDistance', 'globalReliefHeaderOk']) {
    assert.equal(fn(changed, name), fn(specialized, name), name);
  }
  assert.throws(() => applyParentERPDirectionalSource(stripMarkers(specialized), range),
    /globalReliefSampleHeight|policy drift/);
});

test('transform fails closed on exterior anchor drift', () => {
  const specialized = pairBase();
  const drift = specialized.replace(EXTERIOR_ANCHOR, EXTERIOR_ANCHOR.replace('distance, 0.0', 'distance, 0.1'));
  assert.throws(() => applyPointPairParentERPDirectionalSource(drift, range), /exterior anchor drift/);
  assert.throws(() => applyPointPairParentERPDirectionalSource(applyPointPairParentERPDirectionalSource(specialized, range), range),
    /Unmodified point-pair parent ERP/);
});

test('deterministic cap: min(actor,camera) exterior distance picks nearest window', () => {
  const cases = [
    { actor: 820, camera: 210, cap: 210, nearest: 'camera' },
    { actor: 180, camera: 940, cap: 180, nearest: 'actor' },
    { actor: 450, camera: 450, cap: 450, nearest: 'tie' },
  ];
  for (const c of cases) {
    const { distance } = exteriorPairDistance(c.actor, c.camera);
    assert.equal(distance, c.cap, JSON.stringify(c));
    const sample = schema4ExteriorSample(4, c.actor, c.camera, () => [-1, 0]);
    assert.equal(sample.mode, 'fallback');
    assert.equal(sample.reach, c.cap);
    assert.equal(sample.w, 0);
  }
});

test('ERP oracle: grazing exterior admits; pole ray and v3 path stay fallback-only', () => {
  const packet = new Float32Array(16 + 602 * 602 + 200);
  packet.set([4, 1, 4, 2, -10, 100, 2, 0, 0, 16, 602, 35, 12, 0.5, 10800, 16 + 602 * 602]);
  packet[16 + 602 * 602] = 1;
  packet[16 + 602 * 602 + 37] = 16 + 602 * 602 + 80;
  const hooks = {
    parentVersion: () => 1,
    direction: () => [0, 0.999, 0.04],
    fineCoordinate: () => [6.1, 9.2],
    pointVector: () => [0, 0, 0, 0],
    east: dir => normalize3(cross3([0, 1, 0], dir)),
    north: (dir, east) => normalize3(cross3(dir, east)),
    intervalProduct: (a, b) => {
      const p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
      return [Math.min(...p), Math.max(...p)];
    },
  };
  const pos = [0, R_BODY + 50, 0];
  const rd = [1, 0.02, 0];
  const ll = [1, 2];
  const field = 120;
  const parentBound = 80;
  const tangent = 0.5;
  const erpReachCap = 5000;
  const active = parentERPDirectionalTraceOracle(packet, hooks, pos, rd, ll, field, parentBound, tangent, erpReachCap);
  assert.ok(active[0] > 0 && active[0] < parentBound, 'ERP tightens bound');
  const erpSample = schema4ExteriorSample(4, 6000, 9000, () => active);
  assert.equal(erpSample.mode, 'erp');
  assert.equal(erpSample.w, 1);
  assert.equal(erpSample.reach, Math.min(erpReachCap, active[1]));

  const poleHooks = { ...hooks, direction: () => [0.04, 0.999, 0] };
  const pole = parentERPDirectionalTraceOracle(packet, poleHooks, pos, rd, ll, field, parentBound, tangent, erpReachCap);
  assert.equal(pole[0], -1);
  const v3Sample = schema4ExteriorSample(3, 6000, 9000, () => active);
  assert.equal(v3Sample.mode, 'fallback');
});

test('candidate coverage gate: at least one ERP-active and one fallback-only discriminator', t => {
  const summary = [];
  const erpActive = schema4ExteriorSample(4, 8000, 12000, () => [2.5, 4000]);
  summary.push(erpActive);
  const fallbackOnly = schema4ExteriorSample(4, 8000, 12000, () => [-1, 0]);
  summary.push(fallbackOnly);
  assert.equal(erpActive.mode, 'erp');
  assert.equal(fallbackOnly.mode, 'fallback');
  const erpCases = summary.filter(s => s.mode === 'erp');
  assert.ok(erpCases.length >= 1, 'insufficient ERP exercise');
  t.diagnostic(`modes=${summary.map(s => s.mode).join(',')}; erpReach=${erpActive.reach}; fallbackReach=${fallbackOnly.reach}`);
});

function normalize3(v) {
  const l = Math.hypot(...v) || 1;
  return v.map(x => x / l);
}
function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

const fallbackValidator = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallbackValidator) ? fallbackValidator : null);
test('optional Naga: point-pair specialized expand with schema4 exterior parent ERP', { skip: !validator }, () => {
  const graph = manifest.buildSpecularTransportWGSL(ray, {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false,
  });
  const specialized = specializePointPairReliefSource(graph.files['specular-expand.wgsl'], range);
  const source = applyPointPairParentERPDirectionalSource(specialized, range);
  const result = spawnSync(validator, [], { input: stripMarkers(source), encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});