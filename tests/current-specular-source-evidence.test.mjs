import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { summarizeGpuSamples } from './relief-benchmark-stats.mjs';

const root = new URL('../docs/evidence/current-specular-source-20261107/', import.meta.url);
const { get, json } = verifiedEvidence(root);
const report = json('report.json');

function assertNativeSample(row) {
  assert.equal(row.outputSha256, report.vulkan.outputSha256);
  assert.equal(row.mismatchedHalfWords, 460); assert.equal(row.nonfiniteHalfWords, 0);
  assert.equal(row.maxAbsoluteError, 0.087890625); assert.equal(row.exact, false);
  assert.equal(row.tileStageDispatchMs.length, 60);
  let previousEnd = 0n; const sums = Array(5).fill(0), ids = report.sources.map(x => x.id);
  for (const [i, span] of row.tileStageDispatchMs.entries()) {
    assert.equal(span.tileIndex, Math.floor(i / 5)); assert.equal(span.stageIndex, i % 5);
    assert.equal(span.id, ids[i % 5]);
    assert.ok(BigInt(span.startTick) >= previousEnd); assert.ok(BigInt(span.endTick) > BigInt(span.startTick));
    assert.equal(span.ms, Number(BigInt(span.endTick) - BigInt(span.startTick)) * row.timestampPeriodNs / 1e6);
    previousEnd = BigInt(span.endTick); sums[i % 5] += span.ms;
  }
  assert.deepEqual(row.stageDispatchMs, ids.map((id, i) => ({ id, ms: sums[i] })));
  assert.ok(Number.isFinite(row.gpuDispatchMs) && row.gpuDispatchMs >= sums.reduce((a, b) => a + b, 0));
}

test('current source identity and Dawn compiler provenance are not the historical f811 baseline', () => {
  assert.equal(report.captureSha256, 'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b');
  assert.equal(report.sourceRevision, 'd97584d1273c3b78e79d7a8f1b96232ba28a3bce');
  assert.equal(report.sources.length, 5);
  assert.equal(report.sources[3].sha256, '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd');
  const rows = get('dawn-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(rows.length, 2); assert.equal(rows[0].selectedCodeSHA256, report.sources[3].sha256);
  assert.equal(rows[1].ok, true); assert.deepEqual(rows[1].errors, []);
  assert.equal(rows[1].timings.pipelineMs, report.dawn.pipelineMs);
  assert.equal(report.dawn.pipelineMs, 24126.789399999998);
  assert.equal(rows[1].compileOnly, true); assert.equal(rows[1].image, false);
  assert.equal(rows[1].fps, null); assert.equal(rows[1].adapterInfo.isFallbackAdapter, false);
  const guard = json('dawn-guard.json'); assert.equal(guard.exitCode, 0);
  assert.equal(guard.captureSha256, report.captureSha256);
  assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
});

test('480 current-source Vulkan spans, deduplicated image and original strict browser mismatch persist', () => {
  const rows = get('vulkan-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
  const samples = rows.filter(x => x.repeat !== undefined);
  assert.equal(samples.length, 8);
  assert.equal(rows.find(x => x.captureSha256).captureSha256, report.captureSha256);
  for (const [i, row] of samples.entries()) {
    assert.equal(row.repeat, i);
    assertNativeSample(row);
  }
  assert.deepEqual(report.vulkan.samplesMs, samples.map(x => x.gpuDispatchMs));
  const median = a => a.toSorted((a, b) => a - b)[a.length >> 1];
  assert.equal(report.vulkan.medianExcludingFirstMs, median(samples.slice(1).map(x => x.gpuDispatchMs)));
  for (const [i, stage] of report.vulkan.stages.entries()) {
    assert.equal(stage.id, samples[0].stageDispatchMs[i].id);
    assert.equal(stage.medianMs, median(samples.slice(1).map(x => x.stageDispatchMs[i].ms)));
  }
  assert.equal(report.vulkan.imageReference, 'docs/evidence/relief-regional-elision-20261107/vulkan.rgba16float.gz');
  const image = gunzipSync(readFileSync(new URL('../' + report.vulkan.imageReference, import.meta.url)), { maxOutputLength: 4 * 1024 * 1024 });
  assert.equal(createHash('sha256').update(image).digest('hex'), report.vulkan.outputSha256);
  const guard = json('vulkan-guard.json'); assert.equal(guard.exitCode, 1);
  assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
  assert.match(get('vulkan-stderr.log').toString(), /Replay output is not bit-exact/);
  assert.equal(report.performanceAccepted, false); assert.equal(report.browserAccepted, false);
  assert.equal(report.optimizationComparison, null);
});

test('current-source regional comparison keeps the same Solar, images and fixed five-percent gate', () => {
  const comparison = report.currentRegionalComparison;
  assert.equal(comparison.repeats, 20); assert.equal(comparison.reheat, 16); assert.equal(comparison.excludedFirst, 4);
  for (const arm of ['before', 'default', 'after']) {
    const rows = get('regional-' + arm + '-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    const info = rows.find(x => x.captureSha256);
    assert.equal(info.repeats, 20); assert.equal(info.reheat, 16); assert.equal(info.profileStages, true);
    const samples = rows.filter(x => x.repeat !== undefined); assert.equal(samples.length, 20);
    for (const [i, row] of samples.entries()) { assert.equal(row.repeat, i); assertNativeSample(row); }
    const s = summarizeGpuSamples(samples.slice(4).map(x => x.gpuDispatchMs * 1e6));
    assert.equal(comparison.arms[arm].medianMs, s.medianNs / 1e6);
    assert.equal(comparison.arms[arm].p95Ms, s.p95Ns / 1e6);
    assert.deepEqual(comparison.arms[arm].samplesMs, samples.map(x => x.gpuDispatchMs));
    const guard = json('regional-' + arm + '-guard.json');
    assert.equal(guard.captureSha256, arm === 'default' ? report.captureSha256
      : 'beface3030518a3e0d1117d10aa4205aed779691eeed60e908dc1cc1ac175812');
    assert.equal(info.captureSha256, guard.captureSha256);
    assert.equal(guard.binarySha256, '1fbfebb7a6744f7f94cd9b2b66dd8a6b43a7909bbb23b8909a498cabc24874ad');
    assert.equal(guard.exitCode, 1); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
    assert.equal(guard.clockPolicy, 'unaltered'); assert.equal(guard.performanceAccepted, false);
    assert.equal(guard.jobBytes, 6 * 1024 ** 3); assert.equal(guard.wallSeconds, 120);
  }
  const a = comparison.arms.before.medianMs, b = comparison.arms.default.medianMs, c = comparison.arms.after.medianMs;
  assert.equal(comparison.gainVsBefore, 1 - b / a); assert.equal(comparison.gainVsAfter, 1 - b / c);
  assert.equal(comparison.referenceDrift, Math.abs(a - c) / ((a + c) / 2));
  assert.ok(comparison.referenceDrift < 0.05);
  assert.equal(comparison.costAccepted, true);
  assert.ok(comparison.gainVsBefore >= 0.05 && comparison.gainVsAfter >= 0.05);
});
