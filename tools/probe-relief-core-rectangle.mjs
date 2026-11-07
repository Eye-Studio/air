import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { probeReliefWorldDomainFields } from './probe-relief-world-domain-field.mjs';
import { createReliefWorldDomainCases } from './relief-world-domain-cases.mjs';
import { buildReliefCoreRectangleStage } from './relief-core-rectangle-stage.mjs';
import { createReliefCoreRectangleCases, analyzeReliefCoreRectangleReadback } from './relief-core-rectangle-cases.mjs';
import { assessReliefDomainFieldRows } from './relief-domain-field-evidence.mjs';
const check = (ok, text) => { if (!ok) throw Error('Rectangle field probe: ' + text); };
const sha = b => createHash('sha256').update(b).digest('hex');
export function probeReliefCoreRectangle(directory) {
  const baseline = probeReliefWorldDomainFields();
  const load = (path, pin) => {
    const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: 4 * 1024 * 1024 });
    check(sha(bytes) === pin, 'Pinned fixture required: ' + path); return bytes;
  };
  const local = name => existsSync(join(directory, name)) ? readFileSync(join(directory, name))
    : gunzipSync(readFileSync(join(directory, name + '.gz')), { maxOutputLength: 4 * 1024 * 1024 });
  const gpu = JSON.parse(local('report.json'));
  check(gpu.ok && gpu.rectangleMode && gpu.errors.length === 0 && gpu.cleanupErrors.length === 0
    && gpu.sourceSha256 === baseline.model.sourceSha256, 'Successful coherent source GPU report required');
  const artifact = name => {
    const entries = gpu.artifacts.filter(a => a.name === name); check(entries.length === 1, 'Unique artifact required');
    const bytes = local(name); check(bytes.length === entries[0].bytes && sha(bytes) === entries[0].sha256, 'Exact artifact required'); return bytes;
  };
  const cohort = JSON.parse(load('relief-segment-cover-20261106/cohort.json.gz', baseline.pins['relief-segment-cover-20261106/cohort.json.gz']));
  const world = createReliefWorldDomainCases(cohort);
  const radialRaw = load('relief-radial-domain-gpu-20261107/normal.bin.gz', 'b3880effc63d24af72d250d3d02daa2bd6ba115e4b4d670d50d07ad2d5000ca8');
  const prepared = createReliefCoreRectangleCases(radialRaw, world);
  check(artifact('inputs.bin').equals(prepared.bytes), 'Actual world-domain inputs differ');
  const table = artifact('grid.bin'); check(sha(table) === '7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5', 'Actual prepared source table required');
  const grid = { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] },
    values: Float32Array.from({ length: table.length / 4 }, (_, i) => table.readFloatLE(i * 4)) };
  check(isDeepStrictEqual(buildReliefCoreRectangleStage(grid), JSON.parse(artifact('stage.json'))), 'Executed WGSL differs');
  const normalOutput = artifact('normal.bin');
  const rectangle = analyzeReliefCoreRectangleReadback(grid, prepared.bytes, normalOutput, prepared.rows);
  check(isDeepStrictEqual(rectangle, gpu.analysis.normal) && rectangle.actualAccepted > 0 && rectangle.boundaryAccepted > 0
    && rectangle.multiCellAccepted > 0, 'Actual nonvacuous rectangle coverage required');
  const rows = baseline.model.rows.map((row, i) => {
    // Retain independently proven finite canonical-parent support; the GPU
    // source union alone does not establish it or authorize a skip.
    if (!row.field) return row;
    const gpuRow = rectangle.rows[i];
    if (!gpuRow.field) return { ...row, field: null, height: null, radial: null, positiveInModel: false, reason: 'GPU rectangle unresolved' };
    check(isDeepStrictEqual(gpuRow.height, row.height), 'Shared closed-source union differs from CPU baseline');
    const radial = [radialRaw.readFloatLE(i * 64 + 48), radialRaw.readFloatLE(i * 64 + 52)];
    return { ...row, height: gpuRow.height, field: gpuRow.field, radial, positiveInModel: gpuRow.field[0] > row.threshold };
  });
  const cases = JSON.parse(load('relief-geographic-observer-20261107/cases.json.gz', baseline.pins['relief-geographic-observer-20261107/cases.json.gz']));
  const normal = load('relief-geographic-observer-20261107/normal.bin.gz', baseline.pins['relief-geographic-observer-20261107/normal.bin.gz']);
  const changed = load('relief-geographic-observer-20261107/changed.bin.gz', baseline.pins['relief-geographic-observer-20261107/changed.bin.gz']);
  const stats = load('relief-step-overlap-20261107/normal-stats.bin.gz', baseline.pins['relief-step-overlap-20261107/normal-stats.bin.gz']);
  const steps = load('relief-step-overlap-20261107/normal-steps.bin.gz', baseline.pins['relief-step-overlap-20261107/normal-steps.bin.gz']);
  const evidence = assessReliefDomainFieldRows({ rows, cohort, cases, normal, changed, stats, steps });
  return { ...evidence, rectangle: Object.fromEntries(Object.entries(rectangle).filter(([key]) => key !== 'rows')),
    baseline: { normal: baseline.model.normal, overlap: baseline.overlap.all },
    scope: 'Actual GPU source rectangle union/field over retained GPU world projection/radial; CPU finite-parent gate; no live traversal/skip/cost acceptance',
    performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = probeReliefCoreRectangle(process.argv[2]);
  writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report)); if (!report.ok) process.exitCode = 1;
}
