import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { summarizeGpuSamples } from './relief-benchmark-stats.mjs';

const root = new URL('../docs/evidence/relief-regional-elision-20261107/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
const cache = new Map();
function get(name) {
  if (cache.has(name)) return cache.get(name);
  const entry = manifest.files.find(x => x.file === name + '.gz'); assert.ok(entry);
  const b = gunzipSync(readFileSync(new URL(entry.file, root)), { maxOutputLength: 4 * 1024 * 1024 });
  assert.equal(b.length, entry.bytes); assert.equal(sha(b), entry.sha256); cache.set(name, b); return b;
}
const json = n => JSON.parse(get(n).toString().replace(/^\uFEFF/, ''));

test('owned three-call attempt failed in NVIDIA compiler before publishing any output', () => {
  const guard = json('crash-guard.json'), event = json('crash-event.json');
  assert.equal(guard.childId, 24532); assert.equal(guard.exitCode, 0x80000003);
  assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
  assert.equal(event.application, 'specular-replay.exe'); assert.equal(event.module, 'nvgpucomp64.dll');
  assert.equal(event.exception, '80000003'); assert.equal(event.processId, guard.childId);
  assert.equal(get('crash-stderr.log').length, 0);
  const rows = get('crash-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(rows.filter(x => x.repeat !== undefined).length, 0);
});

test('168 actual outputs preserve their backend control image and strict browser failures', () => {
  const r = json('report.json'); let count = 0;
  for (const [arm, summary] of Object.entries(r.arms)) {
    if (arm === 'crash') continue;
    const rows = get(arm + '-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    const samples = rows.filter(x => x.repeat !== undefined); count += samples.length;
    assert.equal(samples.length, arm === 'vk-cold' ? 8 : 20);
    for (const [i, row] of samples.entries()) {
      assert.equal(row.repeat, i); assert.equal(row.outputSha256, summary.outputSha256);
      assert.equal(row.mismatchedHalfWords, arm.startsWith('dx-') ? 346 : 460);
      assert.equal(row.nonfiniteHalfWords, 0); assert.equal(row.exact, false);
      assert.equal(row.performanceAccepted, false); assert.equal(row.tileStageDispatchMs.length, 60);
      let previousEnd = 0n;
      for (const span of row.tileStageDispatchMs) {
        assert.ok(BigInt(span.startTick) >= previousEnd);
        assert.ok(BigInt(span.endTick) > BigInt(span.startTick));
        assert.equal(span.ms, Number(BigInt(span.endTick) - BigInt(span.startTick)) * row.timestampPeriodNs / 1e6);
        previousEnd = BigInt(span.endTick);
      }
    }
    if (samples.length === 20) {
      const s = summarizeGpuSamples(samples.slice(4).map(x => x.gpuDispatchMs * 1e6));
      assert.equal(summary.summary.medianMs, s.medianNs / 1e6);
      assert.equal(summary.summary.p95Ms, s.p95Ns / 1e6);
    }
    const guard = json(arm + '-guard.json');
    assert.equal(guard.exitCode, 1); assert.equal(guard.failure, null);
    assert.deepEqual(guard.cleanupErrors, []); assert.equal(guard.clockPolicy, 'unaltered');
    assert.equal(guard.binarySha256, '1fbfebb7a6744f7f94cd9b2b66dd8a6b43a7909bbb23b8909a498cabc24874ad');
    assert.equal(guard.jobBytes, 6 * 1024 ** 3); assert.equal(guard.wallSeconds, 120);
    assert.match(get(arm + '-stderr.log').toString(), /Replay output is not bit-exact/);
  }
  assert.equal(count, 168); assert.equal(r.outputsVerified, count);
  assert.equal(sha(get('vulkan.rgba16float')), r.arms['vk-expand'].outputSha256);
  assert.equal(sha(get('dx12.rgba16float')), r.arms['dx-expand'].outputSha256);
});

test('fixed five-percent gates reject universal scope but accept Expand on both backends', () => {
  const r = json('report.json');
  for (const [name, c] of Object.entries(r.comparisons)) {
    assert.deepEqual(c.medianMs, [c.before, c.middle, c.after].map(arm => r.arms[arm].summary.medianMs));
    const [a, b, d] = c.medianMs;
    assert.equal(c.gainVsBefore, 1 - b / a); assert.equal(c.gainVsAfter, 1 - b / d);
    assert.equal(c.referenceDrift, Math.abs(a - d) / ((a + d) / 2));
    assert.ok(c.referenceDrift < 0.05);
    assert.equal(c.costAccepted, name !== 'allStages');
    assert.equal(c.costAccepted, c.gainVsBefore >= 0.05 && c.gainVsAfter >= 0.05);
  }
  assert.equal(r.ordinaryAccepted, false); assert.equal(r.browserParityAccepted, false);
});
