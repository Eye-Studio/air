import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const quantile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b), at = (sorted.length - 1) * p;
  return sorted[Math.floor(at)] + (sorted[Math.ceil(at)] - sorted[Math.floor(at)]) * (at % 1);
};
export function analyzePointCellRangeReplay(reports) {
  if (!Array.isArray(reports) || reports.length !== 40) throw Error('Forty complete ABBA reports required');
  const rawMs = [[], []], baseline = reports[0]?.actualOutputSha256;
  if (!/^[a-f0-9]{64}$/.test(baseline ?? '')) throw Error('Baseline image identity missing');
  const { adapter, capture, expectedOutputSha256 } = reports[0];
  if (typeof adapter !== 'string' || !adapter || typeof capture !== 'string' || !capture
    || !/^[a-f0-9]{64}$/.test(expectedOutputSha256 ?? '')) throw Error('Capture/adapter provenance missing');
  for (let i = 0; i < reports.length; i++) {
    const r = reports[i], d = r.queryCounterDiagnostic, candidate = i % 4 === 1 || i % 4 === 2;
    if (r.repeat !== i || r.backend !== 'Vulkan' || r.actualOutputSha256 !== baseline
      || r.adapter !== adapter || r.capture !== capture || r.expectedOutputSha256 !== expectedOutputSha256
      || !d || d.baselineOutputSha256 !== baseline || d.sameBackendExact !== true
      || d.sourceCounterFree !== true || d.candidateArm !== candidate || d.warmup !== (i < 8)
      || !Number.isFinite(d.gpuDispatchMs) || d.gpuDispatchMs <= 0
      || r.differences?.nonfiniteActualHalfWords !== 0) throw Error('Incomplete/changed replay report at ' + i);
    if (i >= 8) rawMs[Number(candidate)].push(d.gpuDispatchMs);
  }
  const median = rawMs.map(v => quantile(v, .5)), p95 = rawMs.map(v => quantile(v, .95));
  const pairedRatios = rawMs[0].map((control, i) => rawMs[1][i] / control);
  return { schemaVersion: 1, scope: 'Captured complete Specular transport on Vulkan; not whole-game FPS, browser or deployment acceptance',
    baselineOutputSha256: baseline, adapter, capture, expectedOutputSha256,
    sourceProvenance: 'Exact original/candidate source pins are enforced by native admission and retained request; individual timing reports do not contain shader bytes.',
    fullImagesChecked: 40, warmupRuns: 8, samplesPerArm: 16,
    rawMs, medianMs: median, p95Ms: p95, medianRatio: median[1] / median[0], p95Ratio: p95[1] / p95[0],
    pairedRatios, pairedMedianRatio: quantile(pairedRatios, .5), candidateWins: pairedRatios.filter(r => r < 1).length,
    interpretation: 'The fixed aggregate gate alone does not establish a stable causal speedup; inspect adjacent pairs and dispersion before any promotion.',
    fixedGate: { maximumMedianRatio: .95, maximumP95Ratio: 1 },
    costGatePassed: median[1] <= median[0] * .95 && p95[1] <= p95[0], productionAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [directory, output] = process.argv.slice(2);
  if (![directory, output].every(p => p && path.isAbsolute(p))) throw Error('Absolute reports directory and NEW output path required');
  const reports = [];
  for (let i = 0; i < 40; i++) reports.push(JSON.parse(await readFile(path.join(directory, `repeat-${i}.json`), 'utf8')));
  const result = analyzePointCellRangeReplay(reports);
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result));
}
