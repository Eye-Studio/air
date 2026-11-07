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
import { assessReliefDomainFieldRows } from './relief-domain-field-evidence.mjs';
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
  const stats = load('relief-step-overlap-20261107/normal-stats.bin.gz'), steps = load('relief-step-overlap-20261107/normal-steps.bin.gz');
  check(sha(stats) === baseline.pins['relief-step-overlap-20261107/normal-stats.bin.gz'] && sha(steps) === baseline.pins['relief-step-overlap-20261107/normal-steps.bin.gz'], 'Pinned canonical events required');
  const evidence = assessReliefDomainFieldRows({ rows, cohort, cases, normal, changed, stats, steps });
  return { ...evidence, radial,
    baseline: { normal: baseline.model.normal, overlap: baseline.overlap.all },
    scope: 'GPU radial/projection plus CPU finite-parent/source composition only; no complete GPU field, skipping or cost acceptance', performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = probeReliefRadialDomain(process.argv[2]);
  writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report)); if (!report.ok) process.exitCode = 1;
}
