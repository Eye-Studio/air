import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createRecordedBodyFixture, analyzeRecordedBodyReport } from './recorded-body-hit-fixture.mjs';
import { createTerrainDdaCornerReuseSource } from '../shaders/webgpu/terrain-dda-corner-reuse.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';

const median = values => { const a = values.toSorted((x, y) => x - y); return (a[7] + a[8]) / 2; };
const tail = values => values.toSorted((x, y) => x - y)[15];
const sha = value => createHash('sha256').update(value).digest('hex');

export function analyzeTerrainDdaReuse(report, reference) {
  const original = analyzeRecordedBodyReport(report, reference);
  const candidate = analyzeRecordedBodyReport({ ...report, words: report.comparisonWords }, reference);
  let differences = 0;
  for (let i = 0; i < report.words.length; i++) if (report.words[i] !== report.comparisonWords[i]) differences++;
  const t = report.timing;
  if (!t || t.samples !== 16 || t.batch !== 8 || t.warmup !== 4
    || t.rawMsUnit !== 'milliseconds per eight-dispatch batch' || !(t.timestampPeriodNs > 0) || !Number.isFinite(t.timestampPeriodNs)
    || !Array.isArray(t.rawMs) || t.rawMs.length !== 2 || t.rawMs.some(a => !Array.isArray(a) || a.length !== 16
      || a.some(n => !Number.isFinite(n) || n <= 0)) || !Array.isArray(t.order) || t.order.length !== 16
    || t.order.some((a, i) => !Array.isArray(a) || a.length !== 2 || a[0] !== i % 2 || a[1] !== 1 - i % 2))
    throw Error('DDA paired timing protocol');
  const medians = t.rawMs.map(a => median(a) / 8), tails = t.rawMs.map(a => tail(a) / 8);
  if (!Array.isArray(t.medianPerDispatchMs) || t.medianPerDispatchMs.length !== 2
    || t.medianPerDispatchMs.some((n, i) => !Number.isFinite(n) || Math.abs(n - medians[i]) > 1e-9))
    throw Error('DDA timing summary mismatch');
  const numeric = !original.invalid && !candidate.invalid && differences === 0;
  const ratio = medians[1] / medians[0], tailRatio = tails[1] / tails[0];
  const cost = ratio <= 0.9 && tailRatio <= 1.05;
  return { status: numeric && cost ? 'PASS' : 'FAIL', numeric: numeric ? 'PASS' : 'FAIL', cost: cost ? 'PASS' : 'FAIL',
    differences, invalid: original.invalid + candidate.invalid, count: reference.count,
    recordedRootDifferences: [original.rootDifferences, candidate.rootDifferences],
    mediansMs: medians, p95Ms: tails, ratio, p95Ratio: tailRatio,
    scope: 'Same-backend complete captured body helper incl local/global terrain; not full traceScene, stage/frame/FPS or cross-backend recorded-root parity' };
}

export async function createTerrainDdaReuseFixture(capture) {
  const base = await createRecordedBodyFixture(capture);
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const candidate = createTerrainDdaCornerReuseSource(base.fixture.code, context.window.EngineWgslModuleSelector.functionRange);
  const fixture = { ...base.fixture, comparisonCode: candidate.source };
  const reference = { ...base.reference, baselineSHA256: sha(fixture.code), candidateSHA256: sha(candidate.source),
    costGate: { medianRatio: 0.9, p95Ratio: 1.05 }, mutation: 'Reuse exact local DDA corner values; no field/root/mask changes' };
  return { reference, files: { ...base.files, 'fixture.json': JSON.stringify(fixture), 'reference.json': JSON.stringify(reference, null, 2) + '\n' } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, capture, directory, executor, ...extra] = process.argv.slice(2);
  if (!['run', 'verify'].includes(mode) || !capture || !directory || !executor || extra.length)
    throw Error('Expected run/verify capture directory absolute-executor/report-path');
  const built = await createTerrainDdaReuseFixture(resolve(capture)), out = resolve(directory);
  let path = resolve(executor);
  if (mode === 'run') {
    await mkdir(out);
    for (const [name, bytes] of Object.entries(built.files)) await writeFile(join(out, name), bytes, { flag: 'wx' });
    path = await executeGpuBufferFixture(out, executor, built.files);
  }
  const report = await readExecutedGpuBufferFixture(out, path, built.files);
  const analysis = analyzeTerrainDdaReuse(report, built.reference);
  if (mode === 'run') await writeFile(join(out, 'analysis.json'), JSON.stringify({ ...analysis, report: path }, null, 2));
  console.log(JSON.stringify(analysis));
  if (analysis.status !== 'PASS') process.exitCode = 1;
}
