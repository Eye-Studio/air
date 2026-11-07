import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { createReliefWorldDomainCases, analyzeReliefWorldDomainReadback } from './relief-world-domain-cases.mjs';
import { buildReliefWorldDomainStage } from './relief-world-domain-stage.mjs';
import { composeReliefWorldDomainFields, assessReliefWorldFieldEvidence } from './relief-world-domain-field.mjs';
import { analyzeReliefStepOverlap } from './relief-step-overlap.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, text) => { if (!ok) throw Error('World field probe: ' + text); };
const base = new URL('../docs/evidence/', import.meta.url);
export function probeReliefWorldDomainFields() {
  const pins = {};
  const load = (path, pin, max = 2 * 1024 * 1024) => {
    const b = gunzipSync(readFileSync(new URL(path, base)), { maxOutputLength: max });
    check(sha(b) === pin, 'Pinned input required: ' + path); pins[path] = pin; return b;
  };
  const prefix = 'relief-world-domain-gpu-20261107/';
  const gpu = JSON.parse(load(prefix + 'report.json.gz', 'e35d527b7207347e043fadfee3396b4a0b2b7f97d5c11c04f0db364a5bf1ce0a'));
  check(gpu.ok && gpu.errors.length === 0 && gpu.cleanupErrors.length === 0, 'Successful actual GPU projection required');
  const artifact = name => {
    const a = gpu.artifacts.find(a => a.name === name); check(a && /^[a-z-]+\.(bin|json)$/.test(name), 'Unique known GPU artifact required');
    const b = load(prefix + name + '.gz', a.sha256); check(b.length === a.bytes, 'Exact GPU artifact extent required'); return b;
  };
  const sourceBytes = load('relief-texture-20261106/textureProbe.bin.gz',
    '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 21 * 1024 * 1024);
  const source = new Float32Array(sourceBytes.length / 4);
  for (let i = 0; i < source.length; i++) source[i] = sourceBytes.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(source), pointFrame = Float32Array.from(snapshot.sources.actor.frame);
  check(artifact('frame.bin').equals(sourceBytes.subarray((2695220 + 4) * 4, (2695220 + 36) * 4)), 'Matching projection/source frame required');
  check(isDeepStrictEqual(buildReliefWorldDomainStage(pointFrame), JSON.parse(artifact('stage.json'))), 'Executed projection stage required');
  const prior = path => load(path, gpu.pins[path]);
  const cohort = JSON.parse(prior('relief-segment-cover-20261106/cohort.json.gz'));
  const cases = JSON.parse(prior('relief-geographic-observer-20261107/cases.json.gz'));
  const normal = prior('relief-geographic-observer-20261107/normal.bin.gz');
  const changed = prior('relief-geographic-observer-20261107/changed.bin.gz');
  const prepared = createReliefWorldDomainCases(cohort);
  check(artifact('inputs.bin').equals(prepared.bytes), 'Exact world-only inputs required');
  const projection = analyzeReliefWorldDomainReadback(prepared, artifact('normal.bin'), normal, changed, cases);
  check(isDeepStrictEqual(projection, gpu.analysis) && projection.positionEscapes === 0 && projection.coordinateEscapes === 0, 'Actual projection revalidation required');
  const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz',
    '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53', 1024);
  const vec = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
  const worldFrame = { radius: vec(22)[1], cameraHeight: vec(14)[3], cameraPosition: vec(1).slice(0, 3), bodyCenter: vec(14).slice(0, 3) };
  const model = composeReliefWorldDomainFields({ snapshot, pointFrame, worldFrame, prepared, projection });
  const lookup = new Map(model.rows.filter(r => ['leaf', 'hit-root-control'].includes(r.kind)).map(r =>
    [r.group + '/' + r.queryIndex + '/' + r.kind + '/' + r.leafIndex, r]));
  const observations = {};
  for (const [group, raw] of [['normal', normal], ['changed', changed]]) {
    const result = { samples: cases.length, supported: 0, unresolved: 0, radialEscapes: 0, heightEscapes: 0, fieldEscapes: 0, unitWeightViolations: 0 };
    cases.forEach((sample, i) => {
      const row = lookup.get(group + '/' + sample.queryIndex + '/' + sample.kind + '/' + (sample.kind === 'leaf' ? sample.leafIndex : null));
      check(row && sample.parameter >= row.interval[0] && sample.parameter <= row.interval[1], 'Complete observation ownership required');
      if (!row.field) { result.unresolved++; return; }
      const field = raw.readFloatLE(i * 80 + 12), height = raw.readFloatLE(i * 80 + 32);
      const weight = raw.readFloatLE(i * 80 + 36), radial = raw.readFloatLE(i * 80 + 72);
      result.supported++;
      result.radialEscapes += Number(radial < row.radial[0] || radial > row.radial[1]);
      result.heightEscapes += Number(height < row.height[0] || height > row.height[1]);
      result.fieldEscapes += Number(field < row.field[0] || field > row.field[1]);
      result.unitWeightViolations += Number(weight !== 1);
    }); observations[group] = result;
  }
  const fieldReport = { canRejectRay: false, segments: { rays: cohort.results.map(ray => ({ queryIndex: ray.index, expectedRoot: ray.expectedRoot,
    bounds: model.rows.filter(r => r.group === 'normal' && r.kind === 'leaf' && r.queryIndex === ray.index)
      .map(r => ({ interval: r.interval, field: r.field, positiveInModel: r.positiveInModel })) })) } };
  const stats = load('relief-step-overlap-20261107/normal-stats.bin.gz', 'ac10adf47c78014f159bd50e6a8ff1040cb4d1a2e75854f6e13f340e1c1b8e82');
  const steps = load('relief-step-overlap-20261107/normal-steps.bin.gz', 'e0d2eba8cbd3949a46e55aafc493e0c059952d26ebf465a06973eb885bcd9f20');
  const overlap = analyzeReliefStepOverlap(fieldReport, stats, steps);
  let stepFieldEscapes = 0;
  overlap.rows.forEach((ray, i) => ray.eventRows.forEach(event => {
    const value = steps.readFloatLE((i * 2048 + event.event) * 16 + 4);
    stepFieldEscapes += Number(fieldReport.segments.rays[i].bounds.some(b => b.field && event.t >= b.interval[0] && event.t <= b.interval[1]
      && (value < b.field[0] || value > b.field[1])));
  }));
  const gates = assessReliefWorldFieldEvidence({ model, observations, overlap, stepFieldEscapes });
  const priorModel = JSON.parse(load('relief-core-source-cover-20261107/report.json.gz',
    '066059e89a398036c8f32a37102c0dc8bf18cde4fe367f9760c4d7ea79e20ec4', 8 * 1024 * 1024));
  check(priorModel.logicalSha256 === model.sourceSha256 && isDeepStrictEqual(priorModel.frame, worldFrame), 'Same source/world baseline required');
  const baseline = { scope: 'Prior CPU projection/radial/source model, no saved GPU work',
    positiveIntervals: priorModel.segments.positive, positiveEvents: priorModel.segments.positiveEvents };
  const comparison = { positiveIntervalDelta: model.normal.positiveIntervals - baseline.positiveIntervals,
    positiveEventDelta: overlap.all.positiveEvents - baseline.positiveEvents };
  return { schemaVersion: 1, ok: gates.ok, gates, pins, worldFrame, model, observations, overlap, stepFieldEscapes, baseline, comparison,
    sourcePins: Object.fromEntries(['relief-world-domain-field.mjs', 'probe-relief-world-domain-field.mjs'].map(name =>
      [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    scope: 'CPU radial/finite-parent/source composition over actual GPU projection ranges and retained observations, not GPU complete-field/skip/cost acceptance',
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeReliefWorldDomainFields(); writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ok: report.ok, normal: report.model.normal, changed: report.model.changed,
    observations: report.observations, overlap: report.overlap.all, stepFieldEscapes: report.stepFieldEscapes, comparison: report.comparison }));
  if (!report.ok) process.exitCode = 1;
}
