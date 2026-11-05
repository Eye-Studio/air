import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePipelineCpuOverlap } from '../tools/analyze-pipeline-cpu-overlap.mjs';
const stamp = ms => new Date(Date.UTC(2026, 10, 5) + ms).toISOString();
function fixture() {
  const expected = { sourceSha256: '1'.repeat(64), captureSha256: '2'.repeat(64), stageId: 'specularSolarLighting', entryPoint: 'specularMain', bindGroups: [] };
  const compile = { state: 'complete', ok: true, retired: true, fixture: expected, sourceSha256: expected.sourceSha256,
    errors: [], validationErrors: [], uncapturedErrors: [], deviceLosses: [], phases: [
      { name: 'module-validation', startUtc: stamp(900), endUtc: stamp(1000), wallMs: 100 },
      { name: 'pipeline-creation', startUtc: stamp(1000), endUtc: stamp(5000), wallMs: 4000 }] };
  const series = { Status: 'CONTEXT_SERIES_OBSERVED', ProcessId: 10, Captures: 5, StartUtc: stamp(0), EndUtc: stamp(6000),
    Epochs: [500, 1500, 2500, 3500, 5500].map((ms, i) => ({ Utc: stamp(ms), ElapsedMilliseconds: ms,
      ProbeWallMilliseconds: 10, ProcessCpu100ns: i * 1000000,
      ActiveThreadInstructionModules: { 'dxcompiler.dll': 1 } })) };
  return { expected, compile, series };
}
test('only CPU intervals fully contained in pipeline creation contribute', () => {
  const { expected, compile, series } = fixture(), result = analyzePipelineCpuOverlap(series, compile, expected);
  assert.equal(result.eligibleIntervals, 2);
  assert.equal(result.activeThreadInstructionModuleObservations['dxcompiler.dll'], 2);
  assert.equal(result.processCpuSecondsInAlignedIntervals, .2);
  assert.equal(result.uncoveredTailMs, 1500);
  assert.match(result.moduleMappingPolicy, /provisional/);
  assert.match(result.scope, /not CPU-time percentages/);
});
test('errors, false source binding, phase/clock gaps and malformed counts never authorize attribution', () => {
  for (const change of [f => f.compile.errors.push('GPU error'), f => f.compile.retired = false,
    f => f.compile.fixture = { ...f.compile.fixture, sourceSha256: '0'.repeat(64) },
    f => f.compile.phases[1].wallMs++, f => f.compile.phases[1].wallMs += 10,
    f => f.series.Status = 'PROBE_OVERHEAD_LIMIT', f => f.series.Epochs[2].ProcessCpu100ns = -1,
    f => f.series.Epochs[1].ProbeWallMilliseconds = '10', f => f.series.Epochs[1].ProbeWallMilliseconds = 101,
    f => f.series.Epochs[1].ActiveThreadInstructionModules = [],
    f => f.series.Epochs[2].ActiveThreadInstructionModules['dxcompiler.dll'] = NaN,
    f => f.series.Epochs[2].ElapsedMilliseconds += 100,
    f => f.series.Captures++, f => f.series.EndUtc = stamp(900)]) {
    const f = fixture(); change(f);
    // A 1 ms phase-clock difference is intentionally allowed for serialized UTC.
    if (f.compile.phases[1].wallMs === 4001) assert.doesNotThrow(() => analyzePipelineCpuOverlap(f.series, f.compile, f.expected));
    else assert.throws(() => analyzePipelineCpuOverlap(f.series, f.compile, f.expected));
  }
  const f = fixture(); f.compile.phases[1] = { name: 'pipeline-creation', startUtc: stamp(5600), endUtc: stamp(5800), wallMs: 200 };
  assert.throws(() => analyzePipelineCpuOverlap(f.series, f.compile, f.expected), /No wholly enclosed/);
});
