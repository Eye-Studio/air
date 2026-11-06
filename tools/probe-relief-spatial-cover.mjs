import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { boundReliefPointCoordinateF32 } from './relief-point-coordinate-envelope.mjs';
import { boundReliefPointSampleF32 } from './relief-point-sample-envelope.mjs';
import { boundReliefGeographyF32 } from './relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 } from './relief-parent-sample-envelope.mjs';
import { boundReliefRadialBoxF32 } from './relief-radial-box-envelope.mjs';
import { boundReliefPositionF32 } from './relief-position-envelope.mjs';
import { f32Mix } from './relief-f32-blend.mjs';
import { f32Sub } from './relief-f32-ops.mjs';
import { buildReliefSpatialCover, lookupReliefSpatialCover } from './relief-spatial-cover.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const check = (ok, text) => { if (!ok) throw Error(text); };
export function probeCapturedSpatialCover() {
  const pins = {};
  const load = (name, pin, max) => {
    const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/' + name, import.meta.url)), { maxOutputLength: max });
    check(sha(bytes) === pin, 'Pinned spatial probe input required: ' + name); pins[name] = pin; return bytes;
  };
  const raw = load('relief-texture-20261106/textureProbe.bin.gz',
    '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 21 * 1024 * 1024);
  const floats = new Float32Array(raw.length / 4);
  for (let i = 0; i < floats.length; i++) floats[i] = raw.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(floats);
  check(snapshot.version === 3, 'Only single actor v3 composition is modeled');
  const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz',
    '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53', 1024);
  const vec = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
  const frame = { radius: vec(22)[1], cameraHeight: vec(14)[3], cameraPosition: vec(1).slice(0, 3), bodyCenter: vec(14).slice(0, 3) };
  const reasons = {};
  const evaluate = box => {
    const fail = reason => { reasons[reason] = (reasons[reason] ?? 0) + 1; return { field: null, reason }; };
    const radial = boundReliefRadialBoxF32(frame, box);
    if (!radial.radial) return fail('radial: ' + radial.reason);
    const coordinate = boundReliefPointCoordinateF32(snapshot.sources.actor.frame, box);
    if (!coordinate.coordinate) return fail('point mapping: ' + coordinate.reason);
    const actor = boundReliefPointSampleF32(snapshot.sources.actor, coordinate.coordinate);
    if (!actor.height) return fail('point source: ' + actor.reason);
    const geography = boundReliefGeographyF32(frame, box);
    if (!geography.latitude) return fail('geography: ' + geography.reason);
    const parent = boundReliefParentSampleF32(snapshot, geography);
    if (!parent.height) return fail('parent: ' + parent.reason);
    return { field: f32Sub(radial.radial, f32Mix(parent.height, actor.height, actor.weight)), reason: null };
  };
  // Fixed camera-relative domain; construction reads no queries, step records,
  // expected roots or observed field values. No per-ray tables are prepared.
  const domain = { minimum: [-16384, -16384, -16384], maximum: [16384, 16384, 16384] };
  const started = performance.now();
  const cover = buildReliefSpatialCover(domain, evaluate, { maxNodes: 1023, maxDepth: 18, tolerance: .3 });
  const prepareWallMs = performance.now() - started;
  const cohort = JSON.parse(load('relief-segment-cover-20261106/cohort.json.gz',
    'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 1024 * 1024));
  const stats = load('relief-step-overlap-20261107/normal-stats.bin.gz',
    'ac10adf47c78014f159bd50e6a8ff1040cb4d1a2e75854f6e13f340e1c1b8e82', 1024);
  const steps = load('relief-step-overlap-20261107/normal-steps.bin.gz',
    'e0d2eba8cbd3949a46e55aafc493e0c059952d26ebf465a06973eb885bcd9f20', 512 * 1024);
  check(cohort.results.length === 12 && stats.length === 256 && steps.length === 393280, 'Exact retained cohort extents required');
  let total = 0, inside = 0, supported = 0, positive = 0, escapes = 0, unsafePositive = 0, visits = 0;
  const rays = cohort.results.map((row, i) => {
    const count = stats.readUInt32LE(i * 16 + 8);
    check(count > 0 && count <= 2048, 'Bounded actual event count required');
    const events = [];
    for (let k = 0; k < count; k++) {
      const offset = (i * 2048 + k) * 16, t = steps.readFloatLE(offset), observed = steps.readFloatLE(offset + 4);
      check(Number.isFinite(t) && t >= 0 && t <= 300000 && Number.isFinite(observed), 'Finite event within modeled tolerance domain required');
      const box = boundReliefPositionF32({ ...row.ray, minimumT: t, maximumT: t }).positionBox;
      const result = lookupReliefSpatialCover(cover, box);
      total++; visits += result.visited; inside += Number(result.visited > 0);
      if (result.field) {
        supported++; escapes += Number(observed < result.field[0] || observed > result.field[1]);
      }
      positive += Number(result.positiveInModel);
      unsafePositive += Number(result.positiveInModel && observed <= Math.max(.05, t * 1e-6));
      events.push({ t, observed, field: result.field, positiveInModel: result.positiveInModel, leaves: result.leaves });
    }
    return { queryIndex: row.index, expectedRoot: row.expectedRoot, events };
  });
  const leaves = cover.nodes.filter(n => !n.children);
  return { schemaVersion: 1, scope: 'CPU shared spatial-box feasibility over retained actual GPU trace events, not new GPU skipping/timing',
    pins, logicalSha256: snapshot.logicalSha256, frame, prepareWallMs, reasons,
    partition: { domain, nodes: cover.nodes.length, leaves: leaves.length, positiveLeaves: leaves.filter(n => n.positiveInModel).length,
      unresolvedLeaves: leaves.filter(n => n.field === null).length, tolerance: cover.tolerance },
    observation: { total, inside, supported, positive, escapes, unsafePositive, visits, rays },
    sourcePins: Object.fromEntries(['relief-spatial-cover.mjs', 'relief-radial-box-envelope.mjs', 'probe-relief-spatial-cover.mjs']
      .map(name => [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeCapturedSpatialCover();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ partition: report.partition, observation: { ...report.observation, rays: undefined },
    prepareWallMs: report.prepareWallMs, reasons: report.reasons }));
}
