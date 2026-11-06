import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { boundReliefPointCoordinateF32 } from './relief-point-coordinate-envelope.mjs';
import { boundReliefPositionF32 } from './relief-position-envelope.mjs';
import { boundReliefRadialF32 } from './relief-radial-envelope.mjs';
import { boundReliefGeographyF32 } from './relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 } from './relief-parent-sample-envelope.mjs';
import { prepareReliefCoreSourceCover, lookupReliefCoreSourceCover, exportReliefCoreSourceGrid } from './relief-core-source-cover.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const check = (ok, text) => { if (!ok) throw Error(text); };
export function probeCapturedCoreSourceCover({ rootControl = false } = {}) {
  check(typeof rootControl === 'boolean', 'Boolean root control required');
  const pins = {};
  const load = (name, pin, max) => {
    const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/' + name, import.meta.url)), { maxOutputLength: max });
    check(sha(bytes) === pin, 'Pinned core source probe input required: ' + name); pins[name] = pin; return bytes;
  };
  const raw = load('relief-texture-20261106/textureProbe.bin.gz',
    '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 21 * 1024 * 1024);
  const floats = new Float32Array(raw.length / 4);
  for (let i = 0; i < floats.length; i++) floats[i] = raw.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(floats);
  const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz',
    '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53', 1024);
  const vec = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
  const frame = { radius: vec(22)[1], cameraHeight: vec(14)[3], cameraPosition: vec(1).slice(0, 3), bodyCenter: vec(14).slice(0, 3) };
  // Preparation is exclusively source-owned: no query/observation has been read.
  const start = performance.now(), cover = prepareReliefCoreSourceCover(snapshot, { maxNodes: rootControl ? 1 : 1023 });
  const prepareWallMs = performance.now() - start;
  const grid = exportReliefCoreSourceGrid(cover), gridBytes = Buffer.alloc(grid.values.byteLength);
  grid.values.forEach((value, i) => gridBytes.writeFloatLE(value, i * 4));
  const cohort = JSON.parse(load('relief-segment-cover-20261106/cohort.json.gz',
    'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 1024 * 1024));
  const stats = load('relief-step-overlap-20261107/normal-stats.bin.gz',
    'ac10adf47c78014f159bd50e6a8ff1040cb4d1a2e75854f6e13f340e1c1b8e82', 1024);
  const steps = load('relief-step-overlap-20261107/normal-steps.bin.gz',
    'e0d2eba8cbd3949a46e55aafc493e0c059952d26ebf465a06973eb885bcd9f20', 512 * 1024);
  check(cohort.results.length === 12 && stats.length === 256 && steps.length === 393280, 'Exact retained cohort extents required');
  const boundQuery = ray => {
    const box = boundReliefPositionF32(ray).positionBox;
    const coordinate = boundReliefPointCoordinateF32(snapshot.sources.actor.frame, box);
    const radial = boundReliefRadialF32(frame, ray);
    const unresolved = reason => ({ height: null, field: null, visited: 0, leaves: [], reason });
    if (!coordinate.coordinate || !radial.radial) return unresolved(coordinate.reason ?? radial.reason);
    // Unit-weight cancellation assumes a finite parent. Certify its finite
    // range separately, even though it is not used to build source bounds.
    const geography = boundReliefGeographyF32(frame, box);
    const parent = geography.latitude ? boundReliefParentSampleF32(snapshot, geography) : null;
    if (!parent?.height) return unresolved('Finite parent unresolved: ' + (parent?.reason ?? geography.reason));
    return lookupReliefCoreSourceCover(cover, coordinate.coordinate, radial.radial);
  };
  let total = 0, supported = 0, positive = 0, escapes = 0, unsafePositive = 0, visits = 0;
  let segmentTotal = 0, segmentSupported = 0, segmentPositive = 0, segmentPositiveEvents = 0, segmentEscapes = 0, segmentUnsafe = 0;
  const reasons = {};
  const rays = cohort.results.map((row, i) => {
    const count = stats.readUInt32LE(i * 16 + 8);
    check(count > 0 && count <= 2048, 'Bounded actual event count required');
    const segments = row.cover.leaves.map(leaf => {
      const [minimumT, maximumT] = leaf.interval;
      const result = boundQuery({ ...row.ray, minimumT, maximumT });
      const positiveInModel = result.field !== null && result.field[0] > Math.max(.05, maximumT * 1e-6);
      segmentTotal++; segmentSupported += Number(result.field !== null); segmentPositive += Number(positiveInModel);
      return { interval: [...leaf.interval], field: result.field, positiveInModel, leaves: result.leaves, reason: result.reason };
    });
    const events = [];
    for (let k = 0; k < count; k++) {
      const offset = (i * 2048 + k) * 16, t = steps.readFloatLE(offset), observed = steps.readFloatLE(offset + 4);
      check(Number.isFinite(t) && t >= 0 && Number.isFinite(observed), 'Finite canonical event required'); total++;
      const result = boundQuery({ ...row.ray, minimumT: t, maximumT: t });
      visits += result.visited;
      const positiveInModel = result.field !== null && result.field[0] > Math.max(.05, t * 1e-6);
      if (result.field) {
        supported++; escapes += Number(observed < result.field[0] || observed > result.field[1]);
      } else reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
      positive += Number(positiveInModel);
      unsafePositive += Number(positiveInModel && observed <= Math.max(.05, t * 1e-6));
      const overlapping = segments.filter(s => t >= s.interval[0] && t <= s.interval[1]);
      const inPositiveSegment = overlapping.some(s => s.positiveInModel);
      segmentPositiveEvents += Number(inPositiveSegment);
      segmentUnsafe += Number(inPositiveSegment && observed <= Math.max(.05, t * 1e-6));
      segmentEscapes += Number(overlapping.some(s => s.field && (observed < s.field[0] || observed > s.field[1])));
      events.push({ t, observed, field: result.field, positiveInModel, inPositiveSegment, leaves: result.leaves, reason: result.reason });
    }
    return { queryIndex: row.index, expectedRoot: row.expectedRoot, segments, events };
  });
  const summarize = rows => ({ events: rows.reduce((n, r) => n + r.events.length, 0),
    positive: rows.reduce((n, r) => n + r.events.filter(e => e.positiveInModel).length, 0) });
  const retainedGpuSamples = {};
  for (const [name, pin] of [['normal', 'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957'],
    ['changed', '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d']]) {
    const bytes = load('relief-geographic-observer-20261107/' + name + '.bin.gz', pin, 1024 * 1024);
    const count = 5334;
    check(bytes.length === (count + 4) * 80, 'Complete retained geography observer records required');
    let inside = 0, heightEscapes = 0, fieldEscapes = 0, unitWeightViolations = 0;
    const rows = [];
    for (let i = 0; i < count; i++) {
      const at = i * 80, x = bytes.readFloatLE(at + 16), y = bytes.readFloatLE(at + 20);
      const height = bytes.readFloatLE(at + 32), weight = bytes.readFloatLE(at + 36);
      const parent = bytes.readFloatLE(at + 68), radial = bytes.readFloatLE(at + 72), field = bytes.readFloatLE(at + 12);
      check([x, y, height, weight, parent, radial, field].every(Number.isFinite), 'Finite actual GPU observer lanes required');
      const result = lookupReliefCoreSourceCover(cover, { x: [x, x], y: [y, y] }, [radial, radial]);
      if (result.height) {
        inside++; unitWeightViolations += Number(weight !== 1);
        heightEscapes += Number(height < result.height[0] || height > result.height[1]);
        fieldEscapes += Number(field < result.field[0] || field > result.field[1]);
      }
      rows.push({ index: i, height: result.height, field: result.field, reason: result.reason });
    }
    retainedGpuSamples[name] = { total: count, inside, heightEscapes, fieldEscapes, unitWeightViolations, rows };
  }
  return { schemaVersion: 1, scope: 'CPU source-coordinate bound feasibility over retained GPU events; not world traversal, GPU skipping or timing',
    pins, logicalSha256: cover.logicalSha256, frame, prepareWallMs, rootControl,
    partition: { nodes: cover.nodes.length, leaves: cover.nodes.filter(n => !n.children).length,
      unresolvedNodes: cover.nodes.filter(n => !n.height).length, coordinate: cover.nodes[0].coordinate },
    directGrid: { width: grid.width, height: grid.height, stride: grid.stride, bytes: gridBytes.length, sha256: sha(gridBytes) },
    observation: { total, supported, positive, escapes, unsafePositive, visits, reasons,
      misses: summarize(rays.filter(r => r.expectedRoot < 0)), hits: summarize(rays.filter(r => r.expectedRoot > 0)), rays },
    segments: { total: segmentTotal, supported: segmentSupported, positive: segmentPositive,
      positiveEvents: segmentPositiveEvents, escapes: segmentEscapes, unsafePositive: segmentUnsafe,
      positiveRootIntervals: rays.filter(r => r.expectedRoot > 0).reduce((n, r) => n + r.segments.filter(s =>
        r.expectedRoot >= s.interval[0] && r.expectedRoot <= s.interval[1] && s.positiveInModel).length, 0) },
    retainedGpuSamples,
    sourcePins: Object.fromEntries(['relief-core-source-bound.mjs', 'relief-core-source-cover.mjs', 'probe-relief-core-source-cover.mjs']
      .map(name => [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check((process.argv.length === 3 || process.argv.length === 4 && process.argv[3] === '--root-control')
    && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json [--root-control]');
  const report = probeCapturedCoreSourceCover({ rootControl: process.argv[3] === '--root-control' });
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ partition: report.partition, observation: { ...report.observation, rays: undefined }, segments: report.segments,
    retainedGpuSamples: Object.fromEntries(Object.entries(report.retainedGpuSamples).map(([key, value]) => [key, { ...value, rows: undefined }])),
    prepareWallMs: report.prepareWallMs }));
}
