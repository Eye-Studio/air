import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { probeReliefWorldDomainFields } from './probe-relief-world-domain-field.mjs';
import { buildReliefRadialDomainStage } from './relief-radial-domain-stage.mjs';
import { createReliefWorldDomainCases } from './relief-world-domain-cases.mjs';
import { analyzeReliefRadialReadback, compactReliefWorldPrefix } from './relief-radial-readback.mjs';
import { encodeReliefRadialWorldFrame } from './relief-radial-world-frame.mjs';
import { f32Sub } from './relief-f32-ops.mjs';
import { analyzeReliefStepOverlap } from './relief-step-overlap.mjs';
import { assessReliefWorldFieldEvidence } from './relief-world-domain-field.mjs';
const check = (ok, text) => { if (!ok) throw Error('GPU radial field: ' + text); };
const sha = b => createHash('sha256').update(b).digest('hex');
export function probeReliefRadialDomain(directory) {
  const baseline = probeReliefWorldDomainFields();
  const load = path => gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: 4 * 1024 * 1024 });
  const local = name => existsSync(join(directory, name)) ? readFileSync(join(directory, name))
    : gunzipSync(readFileSync(join(directory, name + '.gz')), { maxOutputLength: 4 * 1024 * 1024 });
  const gpu = JSON.parse(local('report.json'));
  check(gpu.ok && gpu.radialMode && gpu.errors.length === 0 && gpu.cleanupErrors.length === 0, 'Successful radial GPU report required');
  const artifact = name => {
    const entry = gpu.artifacts.filter(a => a.name === name); check(entry.length === 1, 'Unique artifact required');
    const bytes = local(name);
    check(bytes.length === entry[0].bytes && sha(bytes) === entry[0].sha256, 'Exact artifact required'); return bytes;
  };
  const inputs = Object.fromEntries(Object.entries(gpu.pins).map(([path, pin]) => {
    const bytes = load(path); check(sha(bytes) === pin, 'Pinned observation input required'); return [path, bytes];
  }));
  const cohort = JSON.parse(inputs['relief-segment-cover-20261106/cohort.json.gz']);
  const cases = JSON.parse(inputs['relief-geographic-observer-20261107/cases.json.gz']);
  const prepared = createReliefWorldDomainCases(cohort), raw = artifact('normal.bin'), frameBytes = artifact('frame.bin');
  const frame = Float32Array.from({ length: 32 }, (_, i) => frameBytes.readFloatLE(i * 4));
  check(isDeepStrictEqual(buildReliefRadialDomainStage(frame), JSON.parse(artifact('stage.json'))), 'Executed source differs');
  check(artifact('inputs.bin').equals(prepared.bytes), 'World-only ray inputs differ');
  check(artifact('radial-frame.bin').equals(encodeReliefRadialWorldFrame(baseline.worldFrame).bytes), 'Captured world frame differs');
  const oldPrefix = load('relief-world-domain-gpu-20261107/normal.bin.gz');
  check(compactReliefWorldPrefix(raw, prepared.count).equals(oldPrefix), 'Projection differs from validated baseline');
  const normal = inputs['relief-geographic-observer-20261107/normal.bin.gz'], changed = inputs['relief-geographic-observer-20261107/changed.bin.gz'];
  const radial = analyzeReliefRadialReadback(prepared, raw, normal, changed, cases);
  check(isDeepStrictEqual(radial, gpu.radialAnalysis), 'Radial counters differ');
  check(radial.escapes === 0 && radial.supported > 0 && radial.checked > 0, 'Independent radial safety and coverage required');
  const rows = baseline.model.rows.map((row, i) => {
    if (!row.field) return row;
    if (raw.readFloatLE(i * 64 + 56) !== 1) return { ...row, radial: null, field: null, positiveInModel: false, reason: 'GPU radial unresolved' };
    const radial = [raw.readFloatLE(i * 64 + 48), raw.readFloatLE(i * 64 + 52)], field = f32Sub(radial, row.height);
    return { ...row, radial, field, positiveInModel: field[0] > row.threshold };
  });
  const summarize = group => ({ terrainRows: group.filter(r => r.threshold !== null).length, supported: group.filter(r => r.field).length,
    positiveIntervals: group.filter(r => r.kind === 'leaf' && r.positiveInModel).length,
    positivePoints: group.filter(r => r.kind === 'hit-root-control' && r.positiveInModel).length,
    positiveRootIntervals: group.filter(r => r.group === 'normal' && r.kind === 'leaf' && r.expectedRoot > 0
      && r.expectedRoot >= r.interval[0] && r.expectedRoot <= r.interval[1] && r.positiveInModel).length });
  const model = { normal: summarize(rows.filter(r => r.group === 'normal')), changed: summarize(rows.filter(r => r.group === 'changed')) };
  const observations = {}, lookup = new Map(rows.map(r => [`${r.group}/${r.queryIndex}/${r.kind}/${r.leafIndex}`, r]));
  for (const [group, bytes] of [['normal', normal], ['changed', changed]]) {
    const result = { samples: cases.length, supported: 0, unresolved: 0, radialEscapes: 0, heightEscapes: 0, fieldEscapes: 0, unitWeightViolations: 0 };
    cases.forEach((sample, i) => {
      const r = lookup.get(`${group}/${sample.queryIndex}/${sample.kind}/${sample.kind === 'leaf' ? sample.leafIndex : null}`);
      if (!r?.field) { result.unresolved++; return; } result.supported++;
      for (const [key, offset, bound] of [['radialEscapes', 72, r.radial], ['heightEscapes', 32, r.height], ['fieldEscapes', 12, r.field]]) {
        const v = bytes.readFloatLE(i * 80 + offset); result[key] += Number(v < bound[0] || v > bound[1]);
      }
      result.unitWeightViolations += Number(bytes.readFloatLE(i * 80 + 36) !== 1);
    }); observations[group] = result;
  }
  const fieldReport = { canRejectRay: false, segments: { rays: cohort.results.map(ray => ({ queryIndex: ray.index, expectedRoot: ray.expectedRoot,
    bounds: rows.filter(r => r.group === 'normal' && r.kind === 'leaf' && r.queryIndex === ray.index)
      .map(r => ({ interval: r.interval, field: r.field, positiveInModel: r.positiveInModel })) })) } };
  const stats = load('relief-step-overlap-20261107/normal-stats.bin.gz'), steps = load('relief-step-overlap-20261107/normal-steps.bin.gz');
  check(sha(stats) === baseline.pins['relief-step-overlap-20261107/normal-stats.bin.gz'] && sha(steps) === baseline.pins['relief-step-overlap-20261107/normal-steps.bin.gz'], 'Pinned canonical events required');
  const overlap = analyzeReliefStepOverlap(fieldReport, stats, steps);
  let stepFieldEscapes = 0;
  overlap.rows.forEach((ray, i) => ray.eventRows.forEach(event => {
    const value = steps.readFloatLE((i * 2048 + event.event) * 16 + 4);
    stepFieldEscapes += Number(fieldReport.segments.rays[i].bounds.some(b => b.field && event.t >= b.interval[0] && event.t <= b.interval[1] && (value < b.field[0] || value > b.field[1])));
  }));
  const gates = assessReliefWorldFieldEvidence({ model, observations, overlap, stepFieldEscapes });
  return { ok: gates.ok, gates, radial, model, observations, overlap: overlap.all, stepFieldEscapes,
    baseline: { normal: baseline.model.normal, overlap: baseline.overlap.all },
    scope: 'GPU radial/projection plus CPU finite-parent/source composition only; no complete GPU field, skipping or cost acceptance', performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = probeReliefRadialDomain(process.argv[2]);
  writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report)); if (!report.ok) process.exitCode = 1;
}
