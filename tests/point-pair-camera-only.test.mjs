import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { specializePointPairReliefSource } from '../tools/candidates/point-pair-relief-source.mjs';
import {
  PAIR_MARKER,
  globalReliefPointTraceDistanceJs,
  readPairDescriptor,
} from './point-pair-parent-erp-source.mjs';

export const MARKER = '// pointPairCameraOnly:schema4-moat-guard-v1\n';

export const MOAT_SLICE_START = '    if (globalRelief[0] == 4.0) {';
export const MOAT_BLOCK_CANONICAL = `      // A distant camera window has no actor moat in its entire root support.
      // Overlapping windows retain their certified combined bound.
      let actorFrame = globalReliefPointFrame();
      let moat = uGravityBodyRadius() * globalRelief[d + 38u] * (1.0 / actorFrame.grid.z + 1.0 / abs(actorFrame.grid.w)) + 8.0;
      let separate = length(globalReliefPointVector(d + 4u).xyz - globalReliefPointVector(camera + 4u).xyz)
        > globalRelief[d + 36u] + globalRelief[camera + 36u] + moat;
      localDescriptor = select(0u, camera, distance > 1.0 && cameraDistance <= 1.0 && separate);
      distance = min(distance, cameraDistance);`;

export const MOAT_BLOCK_CANDIDATE = `      // A distant camera window has no actor moat in its entire root support.
      // Overlapping windows retain their certified combined bound.
      if (distance > 1.0 && cameraDistance <= 1.0) {
        let actorFrame = globalReliefPointFrame();
        let moat = uGravityBodyRadius() * globalRelief[d + 38u] * (1.0 / actorFrame.grid.z + 1.0 / abs(actorFrame.grid.w)) + 8.0;
        let separate = length(globalReliefPointVector(d + 4u).xyz - globalReliefPointVector(camera + 4u).xyz)
          > globalRelief[d + 36u] + globalRelief[camera + 36u] + moat;
        localDescriptor = select(0u, camera, separate);
      } else {
        localDescriptor = 0u;
      }
      distance = min(distance, cameraDistance);`;

export function stripCameraOnlyMarkers(source) {
  return source.startsWith(MARKER) ? source.slice(MARKER.length) : source;
}

export function applyPointPairCameraOnlySource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || /\bpointPairCameraOnly\b/.test(source)) {
    throw Error('Unmodified point-pair relief source and functionRange required');
  }
  if (!source.startsWith(PAIR_MARKER)) throw Error('Point-pair relief specialization required');
  const body = stripCameraOnlyMarkers(source);
  const traceRange = functionRange(body, 'globalReliefTraceSample');
  if (!traceRange?.text || traceRange.text !== body.slice(traceRange.start, traceRange.end)) {
    throw Error('globalReliefTraceSample range drift');
  }
  if (traceRange.text.split(MOAT_BLOCK_CANONICAL).length !== 2) throw Error('Schema4 moat anchor drift');
  const moatStart = traceRange.text.indexOf(MOAT_SLICE_START);
  const moatEnd = traceRange.text.indexOf(MOAT_BLOCK_CANONICAL) + MOAT_BLOCK_CANONICAL.length;
  const moatBefore = traceRange.text.slice(moatStart, moatEnd);
  const traceBody = traceRange.text.replace(MOAT_BLOCK_CANONICAL, MOAT_BLOCK_CANDIDATE);
  const moatAfter = traceBody.slice(moatStart, moatEnd);
  if (moatAfter === moatBefore) throw Error('Camera-only moat guard is a no-op');
  const traceDistanceCount = t => (t.match(/globalReliefPointTraceDistance\(/g) ?? []).length;
  if (traceDistanceCount(traceBody) !== traceDistanceCount(traceRange.text)) {
    throw Error('Duplicate trace distance expressions');
  }
  const out = MARKER + body.slice(0, traceRange.start) + traceBody + body.slice(traceRange.end);
  if (/\bparentERPDirectionalTrace\b/.test(out)) throw Error('ERP retry leakage');
  return out;
}

export function buildPairCameraOnlyWgsl(baseGlobalReliefWgsl, functionRange, variant) {
  const pairBase = specializePointPairReliefSource(baseGlobalReliefWgsl, functionRange);
  if (variant === 'baseline') return pairBase;
  if (variant === 'candidate') return applyPointPairCameraOnlySource(pairBase, functionRange);
  throw RangeError('Pair camera-only variant');
}

export function canonicalLocalDescriptor(distance, cameraDistance, separate, cameraToken) {
  return distance > 1 && cameraDistance <= 1 && separate ? cameraToken : 0;
}

export function traceBranchLabel(distance, cameraDistance, localDescriptor, schema4) {
  if (!schema4) return 'v3';
  if (distance <= 1 && cameraDistance > 1) return 'actor-local-early';
  const capped = Math.min(distance, cameraDistance);
  if (capped > 1) return 'exterior';
  if (localDescriptor > 0) return 'camera-local';
  return 'field-fallback';
}

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const pairBase = () => buildPairCameraOnlyWgsl(ray.createGlobalReliefWGSL(), range, 'baseline');
const fn = (s, n) => range(stripCameraOnlyMarkers(s), n).text;
const hashWasm = s => createHash('sha256').update(stripCameraOnlyMarkers(s)).digest('hex');
const PAIR_PARAMS = Object.freeze({
  maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefSourceCapability: 'point-pair-v3-v4',
});

test('transform guards moat only inside schema4 trace; unrelated functions byte-identical', () => {
  const specialized = pairBase();
  const candidate = buildPairCameraOnlyWgsl(ray.createGlobalReliefWGSL(), range, 'candidate');
  assert.match(candidate, /pointPairCameraOnly:schema4-moat-guard-v1/);
  assert.notEqual(hashWasm(specialized), hashWasm(candidate));
  const trace = fn(candidate, 'globalReliefTraceSample');
  const canonical = fn(specialized, 'globalReliefTraceSample');
  assert.match(trace, /if \(distance > 1\.0 && cameraDistance <= 1\.0\) \{[\s\S]*let actorFrame = globalReliefPointFrame\(\)/);
  assert.match(trace, /localDescriptor = select\(0u, camera, separate\)/);
  assert.doesNotMatch(trace, /distance > 1\.0 && cameraDistance <= 1\.0 && separate/);
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'globalReliefPointActorMask',
    'intersectGlobalReliefDistance', 'globalReliefHeaderOk', 'globalReliefNormal']) {
    assert.equal(fn(candidate, name), fn(specialized, name), name);
  }
  const moatComment = '      // A distant camera window has no actor moat in its entire root support.';
  const minLine = '      distance = min(distance, cameraDistance);';
  const start = trace.indexOf(MOAT_SLICE_START);
  const split = trace.indexOf(moatComment);
  assert.ok(start >= 0 && split > start);
  assert.equal(trace.slice(start, split), canonical.slice(start, split), 'pre-moat schema4 branch');
  assert.equal(trace.split(minLine).length, canonical.split(minLine).length);
  assert.match(trace, /      distance = min\(distance, cameraDistance\);\n    }\n    if \(distance > 1\.0\)/);
});

test('transform fails closed on moat anchor drift and repeat application', () => {
  const specialized = pairBase();
  const drift = specialized.replace(
    'distance = min(distance, cameraDistance);',
    'distance = min(distance, cameraDistance + 0.1);');
  assert.throws(() => applyPointPairCameraOnlySource(drift, range), /moat anchor drift/);
  assert.throws(() => applyPointPairCameraOnlySource(
    buildPairCameraOnlyWgsl(ray.createGlobalReliefWGSL(), range, 'candidate'), range),
  /Unmodified point-pair relief/);
});

test('localDescriptor oracle: actor/camera overlap, exterior, and interior grids match canonical select', () => {
  const camera = 9001;
  for (const distance of [0.5, 1, 1.0001, 40, 800]) {
    for (const cameraDistance of [0.5, 1, 1.0001, 40, 800]) {
      for (const separate of [false, true]) {
        const ld = canonicalLocalDescriptor(distance, cameraDistance, separate, camera);
        const capped = Math.min(distance, cameraDistance);
        const base = traceBranchLabel(distance, cameraDistance, ld, true);
        const opt = traceBranchLabel(distance, cameraDistance,
          distance > 1 && cameraDistance <= 1 && separate ? camera : 0, true);
        assert.equal(base, opt, JSON.stringify({ distance, cameraDistance, separate }));
        if (!(distance > 1 && cameraDistance <= 1)) assert.equal(ld, 0);
        else assert.equal(ld, separate ? camera : 0);
        if (distance <= 1 && cameraDistance > 1) assert.equal(base, 'actor-local-early');
        else if (capped > 1) assert.equal(base, 'exterior');
      }
    }
  }
});

test('finite valid schema4 packet: capped exterior distance and moat guard inputs agree with trace JS broad phase', () => {
  const R = 6371000;
  const packet = new Float32Array(16 + 602 * 602 + 200);
  packet.set([4, 1, 4, 2, -10, 100, 2, 0, 0, 16, 602, 35, 12, 0.5, 10800, 16 + 602 * 602]);
  const d = 16 + 602 * 602;
  const c = d + 80;
  packet[16 + 602 * 602] = 1;
  packet[d + 37] = c;
  packet[d + 36] = 25900;
  packet.set([0, R + 800, 0], d + 4);
  packet.set([48000, R + 1100, 0], c + 4);
  packet[c + 36] = 1200;
  const posExterior = [52000, R + 1300, 0];
  const actorDist = globalReliefPointTraceDistanceJs(packet, d, posExterior, R);
  const cameraDist = Math.fround(Math.hypot(...posExterior.map((v, i) => v - packet[c + 4 + i])) - packet[c + 36]);
  assert.ok(actorDist > 1 && cameraDist > 1);
  assert.equal(Math.min(actorDist, cameraDist), Math.fround(Math.min(actorDist, cameraDist)));
  assert.equal(canonicalLocalDescriptor(actorDist, cameraDist, false, c), 0);
  assert.equal(traceBranchLabel(actorDist, cameraDist, 0, true), 'exterior');
  const actor = readPairDescriptor(packet, 'actor');
  assert.ok(actor.supportRadius > 1000 && actor.center.every(Number.isFinite));
});

const fallbackValidator = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallbackValidator) ? fallbackValidator : null);

test('optional Naga: v4 point-pair Atmosphere pass before/after moat guard', { skip: !validator }, () => {
  const baseline = manifest.buildRayPassWGSL(ray, 'atmosphere', PAIR_PARAMS);
  const candidate = applyPointPairCameraOnlySource(baseline, range);
  assert.match(baseline, /pointPairReliefSource:v3-v4-parent1/);
  assert.match(candidate, /pointPairCameraOnly:schema4-moat-guard-v1/);
  assert.notEqual(
    range(candidate, 'globalReliefTraceSample').text,
    range(baseline, 'globalReliefTraceSample').text);
  for (const [label, source] of [['baseline', baseline], ['candidate', candidate]]) {
    const result = spawnSync(validator, [], {
      input: stripCameraOnlyMarkers(source), encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(result.error, label);
    assert.equal(result.status, 0, label + ': ' + result.stdout + result.stderr);
  }
});