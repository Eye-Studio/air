import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const root = new URL('../docs/evidence/relief-global-exit-20261107/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
function get(name) {
  const entry = manifest.files.find(x => x.file === name + '.gz');
  assert.ok(entry);
  const bytes = gunzipSync(readFileSync(new URL(entry.file, root)), { maxOutputLength: 4 * 1024 * 1024 });
  assert.equal(bytes.length, entry.bytes); assert.equal(sha(bytes), entry.sha256);
  return bytes;
}
const json = name => JSON.parse(get(name).toString().replace(/^\uFEFF/, ''));
const median = a => a.toSorted((a, b) => a - b)[a.length >> 1];

test('32 retained native outputs and all owned children preserve strict browser failure', () => {
  assert.equal(sha(get('native.rgba16float')), '6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39');
  const report = json('report.json');
  for (const arm of ['candidate', 'before', 'middle', 'after']) {
    const rows = get(arm + '-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    const samples = rows.filter(x => x.repeat !== undefined);
    assert.equal(samples.length, 8);
    for (const [repeat, row] of samples.entries()) {
      assert.equal(row.repeat, repeat);
      assert.equal(row.outputSha256, '6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39');
      assert.equal(row.mismatchedHalfWords, 460); assert.equal(row.nonfiniteHalfWords, 0);
      assert.equal(row.maxAbsoluteError, 0.087890625); assert.equal(row.exact, false);
      assert.equal(row.performanceAccepted, false);
      assert.equal(row.tileStageDispatchMs.length, 60);
      for (const span of row.tileStageDispatchMs) {
        assert.ok(BigInt(span.endTick) > BigInt(span.startTick));
        assert.equal(span.ms, Number(BigInt(span.endTick) - BigInt(span.startTick)) * row.timestampPeriodNs / 1e6);
      }
    }
    assert.deepEqual(report.arms[arm].allGpuMs, samples.map(x => x.gpuDispatchMs));
    assert.equal(report.arms[arm].medianGpuMs, median(samples.slice(1).map(x => x.gpuDispatchMs)));
    const guard = json(arm + '-guard.json');
    assert.equal(guard.exitCode, 1); assert.equal(guard.failure, null);
    assert.deepEqual(guard.cleanupErrors, []); assert.equal(guard.clockPolicy, 'unaltered');
    assert.equal(guard.jobBytes, 6 * 1024 ** 3); assert.equal(guard.wallSeconds, 120);
    assert.equal(guard.performanceAccepted, false);
    assert.match(get(arm + '-stderr.log').toString(), /Replay output is not bit-exact/);
  }
});

test('stable reference brackets reject the slower candidate, not relax the gate', () => {
  const r = json('report.json'), a = r.arms;
  const reference = (a.before.medianGpuMs + a.after.medianGpuMs) / 2;
  assert.equal(r.referenceMeanMs, reference);
  assert.equal(r.ratio, a.middle.medianGpuMs / reference);
  assert.equal(r.referenceDrift, Math.abs(a.before.medianGpuMs - a.after.medianGpuMs) / reference);
  assert.ok(r.referenceDrift < 0.05); assert.ok(r.ratio > 1.03);
  assert.equal(r.performanceAccepted, false); assert.equal(r.ordinaryAccepted, false);
  assert.ok(a.candidate.compileMs.find(x => x.stage === 'specularSolarLighting').ms > 66000);
});
