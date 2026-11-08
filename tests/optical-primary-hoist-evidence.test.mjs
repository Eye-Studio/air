import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { summarizeOpticalWholeTimestamps } from '../tools/helpers/optical-pass-profiler.mjs';

const root = new URL('../docs/evidence/optical-primary-hoist-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];
async function load(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const url = new URL(pin.file, root);
  assert.ok(url.href.startsWith(new URL('../', root).href));
  const stored = await readFile(url);
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}

test('primary hoist authenticates exact outputs and refuses ordinary quality/FPS acceptance', async () => {
  assert.equal(index.mode, 'optical-primary-hoist'); assert.equal(index.schedulingAccepted, true);
  for (const key of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(index[key], false);
  for (const key of Object.keys(index.artifacts)) await load(key);
  const finals = Object.keys(index.artifacts).filter(key => /^before\/final-.*\.bin$/.test(key));
  assert.equal(finals.length, 7);
  for (const key of finals) for (const phase of ['candidate', 'repeat'])
    assert.deepEqual(await load(key.replace('before/', phase + '/')), await load(key));
});

test('raw timestamp markers and CPU records independently reproduce stable primary A/B/A gain', async () => {
  const pair = JSON.parse(await load('paired-report.json')), medians = [];
  assert.equal(pair.comparison, 'primary'); assert.deepEqual(pair.sequence, ['tiled', 'view', 'tiled']);
  assert.equal(pair.comparedReadbacks, 14);
  for (const name of ['before', 'candidate', 'repeat']) {
    const report = JSON.parse(await load(name + '/report.json'));
    assert.equal(report.primary, name === 'candidate' ? 'view' : 'tiled');
    assert.equal(report.measurement, 'whole'); assert.equal(report.transportPass, 'staged');
    assert.equal(report.bindingCache, 'on'); assert.deepEqual(report.size, [960, 544]);
    assert.equal(report.tileCount, 135); assert.equal(report.frames, 12);
    assert.equal(report.warmupFrames, 4);
    assert.deepEqual(report.records.map(r => r.frame), Array.from({ length: 12 }, (_, i) => i + 1));
    assert.equal(report.expectedCount, 11); assert.equal(report.reactivePixels, 0);
    assert.equal(report.staticAccumulationAccepted, true); assert.equal(report.freshTransport, true);
    assert.equal(report.retainedHdrInputs, false); assert.deepEqual(report.errors, []);
    assert.equal(report.afterDispose.retainedBytes, 0);
    for (const record of report.records) {
      assert.ok(Number.isFinite(record.wholeGpuMs) && record.wholeGpuMs > 0);
      assert.ok(Number.isFinite(record.encodeMs) && record.encodeMs > 0);
      assert.equal(summarizeOpticalWholeTimestamps(await load(`${name}/frame${record.frame}-timestamps.bin`)).wholeGpuMs, record.wholeGpuMs);
    }
    const measured = report.records.slice(report.warmupFrames);
    assert.equal(median(measured.map(r => r.wholeGpuMs)), report.medians.wholeGpuMs);
    assert.equal(median(measured.map(r => r.encodeMs)), report.medians.encodeMs);
    medians.push(report.medians);
  }
  const [a, b, r] = medians, gpu = (a.wholeGpuMs + r.wholeGpuMs) / 2, cpu = (a.encodeMs + r.encodeMs) / 2;
  assert.equal(pair.gpuDrift, Math.abs(a.wholeGpuMs - r.wholeGpuMs) / gpu);
  assert.equal(pair.cpuDrift, Math.abs(a.encodeMs - r.encodeMs) / cpu);
  assert.equal(pair.gpuGain, 1 - b.wholeGpuMs / gpu);
  assert.equal(pair.cpuEncodeGain, 1 - b.encodeMs / cpu);
  const accepted = pair.gpuDrift <= .05 && pair.cpuDrift <= .15 && b.wholeGpuMs < gpu && b.encodeMs < cpu;
  assert.equal(accepted, true); assert.equal(pair.schedulingAccepted, accepted);
  assert.ok(pair.gpuGain > .19); assert.equal(pair.ordinaryAccepted, false); assert.equal(pair.qualityAccepted, false);
});
