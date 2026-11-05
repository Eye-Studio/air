import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const time = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,7}Z$/.test(value)) throw Error('UTC timestamp required');
  const n = Date.parse(value);
  if (!Number.isFinite(n) || new Date(n).toISOString().slice(0, 23) !== value.slice(0, 23)) throw Error('Invalid UTC timestamp');
  return n;
};

export function analyzePipelineCpuOverlap(series, compile, expected) {
  if (series?.Status !== 'CONTEXT_SERIES_OBSERVED' || !Array.isArray(series.Epochs) || series.Captures !== series.Epochs.length
      || series.Captures < 2 || series.Captures > 600 || !Number.isSafeInteger(series.ProcessId) || series.ProcessId <= 0
      || compile?.state !== 'complete' || compile.ok !== true || compile.retired !== true
      || ['errors', 'validationErrors', 'uncapturedErrors', 'deviceLosses'].some(k => !Array.isArray(compile[k]) || compile[k].length)) throw Error('Complete successful observations required');
  for (const key of ['sourceSha256', 'captureSha256', 'stageId', 'entryPoint', 'bindGroups'])
    if (JSON.stringify(compile.fixture?.[key]) !== JSON.stringify(expected[key])) throw Error('Independent source/layout fixture differs');
  if (compile.sourceSha256 !== expected.sourceSha256 || !Array.isArray(compile.phases) || compile.phases.length !== 2) throw Error('Source/phase inventory differs');
  const [module, pipeline] = compile.phases;
  if (module.name !== 'module-validation' || pipeline.name !== 'pipeline-creation') throw Error('Phase ownership');
  for (const phase of [module, pipeline]) {
    if (!(phase.wallMs >= 0) || !Number.isFinite(phase.wallMs)
        || Math.abs(time(phase.endUtc) - time(phase.startUtc) - phase.wallMs) > 2) throw Error('Phase clocks disagree');
  }
  const start = time(pipeline.startUtc), end = time(pipeline.endUtc), profileStart = time(series.StartUtc), profileEnd = time(series.EndUtc);
  if (!(end > start && profileEnd > profileStart && profileEnd - profileStart <= 121000)
      || time(module.endUtc) > start) throw Error('Invalid phase/profile ordering');
  const modules = new Map(); let eligible = 0, cpu = 0, first = null, last = null;
  for (let i = 0; i < series.Epochs.length; i++) {
    const e = series.Epochs[i], at = time(e.Utc);
    if (!Number.isSafeInteger(e.ProcessCpu100ns) || e.ProcessCpu100ns < 0 || !Number.isFinite(e.ProbeWallMilliseconds) || !(e.ProbeWallMilliseconds > 0 && e.ProbeWallMilliseconds <= 100)
        || !Number.isFinite(e.ElapsedMilliseconds) || Math.abs(at - profileStart - e.ElapsedMilliseconds) > 2
        || at > profileEnd || !e.ActiveThreadInstructionModules || Object.getPrototypeOf(e.ActiveThreadInstructionModules) !== Object.prototype) throw Error('Invalid epoch');
    for (const [name, n] of Object.entries(e.ActiveThreadInstructionModules))
      if (!name || /[/\\:]/.test(name) || !Number.isSafeInteger(n) || n <= 0 || n > 4096) throw Error('Invalid module observation');
    if (!i) continue;
    const previous = series.Epochs[i - 1], previousAt = time(previous.Utc);
    if (at <= previousAt || e.ProcessCpu100ns < previous.ProcessCpu100ns) throw Error('Epoch order/counter regression');
    // CPU deltas span two snapshots. Exclude any boundary-crossing interval;
    // reserve 1 ms for serialized UTC precision instead of rounding into a phase.
    if (previousAt - previous.ProbeWallMilliseconds - 1 < start || at + 1 > end) continue;
    eligible++; cpu += e.ProcessCpu100ns - previous.ProcessCpu100ns;
    first ??= previousAt - previous.ProbeWallMilliseconds; last = at;
    for (const [name, n] of Object.entries(e.ActiveThreadInstructionModules)) modules.set(name, (modules.get(name) ?? 0) + n);
  }
  if (!eligible) throw Error('No wholly enclosed pipeline intervals; no compilation attribution');
  return { schema: 1, sourceSha256: expected.sourceSha256, captureSha256: expected.captureSha256,
    processId: series.ProcessId, moduleValidationMs: module.wallMs, pipelineCreationMs: pipeline.wallMs,
    profileStartUtc: series.StartUtc, profileEndUtc: series.EndUtc, eligibleIntervals: eligible,
    fullyObservedSpanMs: last - first, processCpuSecondsInAlignedIntervals: cpu / 1e7,
    uncoveredHeadMs: Math.max(0, first - start), uncoveredTailMs: Math.max(0, end - last),
    activeThreadInstructionModuleObservations: Object.fromEntries([...modules].sort((a, b) => b[1] - a[1])),
    moduleMappingPolicy: series.ModuleMappingPolicy ?? 'legacy-single-inventory; labels provisional',
    scope: 'Instruction-module samples in aligned API intervals; not CPU-time percentages, exact compiler pass attribution, GPU utilization or FPS',
    limits: ['Unobserved phase head/tail and compiler subprocesses are not attributed',
      'A previously active thread can be parked at snapshot time; ntdll/win32u observations do not prove compiler work',
      'PSS sampling perturbs timing; this is not a controlled cold compilation comparison'] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [cpuFile, apiFile, captureFile, output] = process.argv.slice(2);
  if (![cpuFile, apiFile, captureFile, output].every(p => p && path.isAbsolute(p))) throw Error('Absolute CPU/API/capture/new-output paths required');
  const bytes = await readFile(captureFile), captureSha256 = sha(bytes);
  if (captureSha256 !== '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596') throw Error('Pinned frame217 capture required');
  const capture = decodeSpecularCapture(bytes); validateSpecularCapture(capture);
  const stage = capture.manifest.stages.find(s => s.id === 'specularSolarLighting');
  const expected = { sourceSha256: sha(stage.code), captureSha256, stageId: stage.id, entryPoint: stage.entryPoint, bindGroups: stage.bindGroups };
  const result = analyzePipelineCpuOverlap(JSON.parse(await readFile(cpuFile, 'utf8')), JSON.parse(await readFile(apiFile, 'utf8')), expected);
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
}
