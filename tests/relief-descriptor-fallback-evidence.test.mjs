import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const root = new URL('../docs/evidence/relief-descriptor-fallback-20261107/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root)));
function get(name) {
  const entry = manifest.files.find(x => x.file === name + '.gz'); assert.ok(entry);
  const b = gunzipSync(readFileSync(new URL(entry.file, root)), { maxOutputLength: 1024 * 1024 });
  assert.equal(b.length, entry.bytes);
  assert.equal(createHash('sha256').update(b).digest('hex'), entry.sha256); return b;
}
const json = n => JSON.parse(get(n).toString().replace(/^\uFEFF/, ''));

test('actual same-package compile records retain positive provenance, limits and no image acceptance', () => {
  const r = json('report.json');
  for (const arm of ['before', 'candidate']) {
    const rows = get(arm + '-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(rows.length, 2); assert.equal(rows[0].event, 'provenance');
    assert.equal(rows[0].backend, 'd3d12'); assert.equal(rows[0].stage, 'specularSolarLighting');
    assert.equal(rows[0].selectedCodeSHA256, r.arms[arm].selectedCodeSHA256);
    assert.equal(rows[1].ok, true); assert.deepEqual(rows[1].errors, []);
    assert.equal(rows[1].timings.pipelineMs, r.arms[arm].pipelineMs);
    assert.equal(rows[1].adapterInfo.isFallbackAdapter, false);
    assert.equal(rows[1].compileOnly, true); assert.equal(rows[1].image, false); assert.equal(rows[1].fps, null);
    const guard = json(arm + '-guard.json');
    assert.equal(guard.exitCode, 0); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
    assert.equal(guard.jobBytes, 6 * 1024 ** 3); assert.equal(guard.wallSeconds, 120);
    assert.equal(guard.clockPolicy, 'unaltered'); assert.equal(guard.performanceAccepted, false);
    assert.equal(guard.binarySha256, '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f');
  }
});

test('first comparison fails fixed gate; absent after/native runs cannot become acceptance', () => {
  const r = json('report.json');
  assert.equal(r.arms.before.pipelineMs, 27470.6755); assert.equal(r.arms.candidate.pipelineMs, 32730.6364);
  assert.equal(r.ratio, r.arms.candidate.pipelineMs / r.arms.before.pipelineMs);
  assert.equal(r.requiredRatio, 0.8); assert.ok(r.ratio > r.requiredRatio);
  assert.equal(r.compileAccepted, false); assert.equal(r.afterControlRun, false);
  assert.equal(r.nativeMatrixRun, false); assert.equal(r.ordinaryAccepted, false);
});
