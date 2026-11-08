import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { run as render } from './optical-live-budget-gpu.mjs';

export async function run([modulePath, output, comparison = 'bindings']) {
  assert.ok(['pass', 'bindings', 'primary'].includes(comparison));
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const results = [];
  const cacheControl = comparison === 'primary' ? 'on' : 'off';
  for (const [name, policy, cache, primary] of [['before', 'staged', cacheControl, 'tiled'],
    ['candidate', comparison === 'pass' ? 'view' : 'staged', comparison === 'bindings' || comparison === 'primary' ? 'on' : 'off', comparison === 'primary' ? 'view' : 'tiled'], ['repeat', 'staged', cacheControl, 'tiled']])
    results.push(await render([modulePath, join(output, name), policy, 'whole', cache, primary]));
  const names = Object.keys(results[0].pins).filter(name => /^final-.*\.bin$/.test(name));
  let compared = 0;
  for (const name of names) {
    const before = await readFile(join(output, 'before', name));
    for (const candidate of ['candidate', 'repeat']) { assert.deepEqual(await readFile(join(output, candidate, name)), before, `Exact transport scheduling parity: ${name}`); compared++; }
  }
  const [a, b, repeat] = results.map(r => r.medians), meanGpu = (a.wholeGpuMs + repeat.wholeGpuMs) / 2, meanCpu = (a.encodeMs + repeat.encodeMs) / 2;
  const gpuDrift = Math.abs(a.wholeGpuMs - repeat.wholeGpuMs) / meanGpu, cpuDrift = Math.abs(a.encodeMs - repeat.encodeMs) / meanCpu;
  const report = { executionPassed: true, size: results[0].size, comparison, sequence: comparison === 'pass' ? ['staged', 'view', 'staged'] : comparison === 'primary' ? ['tiled', 'view', 'tiled'] : ['off', 'on', 'off'], measurement: 'whole', comparedReadbacks: compared,
    before: a, candidate: b, repeat, gpuDrift, cpuDrift, gpuGain: 1 - b.wholeGpuMs / meanGpu, cpuEncodeGain: 1 - b.encodeMs / meanCpu,
    // This can admit the scheduling change, never the unfinished optical image.
    stableGpu: gpuDrift <= .05, stableCpu: cpuDrift <= .15,
    schedulingAccepted: gpuDrift <= .05 && cpuDrift <= .15 && b.wholeGpuMs < meanGpu && b.encodeMs < meanCpu,
    staticAccumulationAccepted: results.every(r => r.staticAccumulationAccepted),
    ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
    scope: `Same complete fresh transport; only ${comparison === 'pass' ? 'compute pass boundaries' : comparison === 'primary' ? 'full-view versus tiled primary visibility dispatch' : 'bounded bind-group reuse'} differ. Unwrapped CPU encode and two GPU marker passes. Not ordinary game FPS, camera-motion quality or whole-goal acceptance.` };
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report)); return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).catch(error => { console.error(error?.stack ?? error?.message ?? String(error)); process.exitCode = 1; });
