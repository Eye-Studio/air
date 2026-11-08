import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { summarizeOpticalWholeTimestamps } from '../tools/helpers/optical-pass-profiler.mjs';
const root = new URL('../docs/evidence/optical-view-budget-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root))), sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function load(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root)); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];
test('representative 960x544 captures authenticate, deduplicate exact outputs and refuse final optical/FPS acceptance', async () => {
  assert.equal(index.mode, 'optical-budget'); assert.equal(index.cpuRecordingAccepted, true); assert.equal(index.gpuSpeedAccepted, false);
  assert.equal(index.ordinaryAccepted, false); assert.equal(index.qualityAccepted, false);
  for (const name of Object.keys(index.artifacts)) await load(name);
  for (const name of Object.keys(index.artifacts).filter(name => /^before\/final-.*\.bin$/.test(name)))
    for (const candidate of ['candidate', 'repeat']) assert.deepEqual(await load(name.replace('before/', candidate + '/')), await load(name));
  for (const name of ['before', 'candidate', 'repeat', 'stages', 'rejected-before', 'rejected-view', 'rejected-repeat']) {
    const report = JSON.parse(await load(name + '/report.json'));
    assert.equal(report.executionPassed, true); assert.deepEqual(report.size, [960, 544]); assert.equal(report.tileCount, 135);
    assert.equal(report.freshTransport, true); assert.equal(report.retainedHdrInputs, false); assert.deepEqual(report.errors, []);
    assert.equal(report.expectedCount, 1); assert.equal(report.reactivePixels, 960 * 544); assert.equal(report.staticAccumulationAccepted, false);
    assert.equal(report.afterDispose.retainedBytes, 0); assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
  }
});
test('whole-region raw timestamps and recorded CPU samples reproduce clean A/B/A CPU gain without GPU speed admission', async () => {
  const pair = JSON.parse(await load('paired-report.json')), reports = [];
  assert.equal(pair.comparison, 'bindings'); assert.deepEqual(pair.sequence, ['off', 'on', 'off']);
  assert.equal(pair.comparedReadbacks, 14); assert.equal(pair.stableCpu, true); assert.equal(pair.stableGpu, false); assert.equal(pair.schedulingAccepted, false);
  for (const name of ['before', 'candidate', 'repeat']) {
    const report = JSON.parse(await load(name + '/report.json')); reports.push(report);
    assert.equal(report.measurement, 'whole'); assert.equal(report.transportPass, 'staged');
    for (const record of report.records) assert.equal(summarizeOpticalWholeTimestamps(await load(`${name}/frame${record.frame}-timestamps.bin`)).wholeGpuMs, record.wholeGpuMs);
    const measured = report.records.slice(report.warmupFrames);
    assert.equal(median(measured.map(r => r.wholeGpuMs)), report.medians.wholeGpuMs);
    assert.equal(median(measured.map(r => r.encodeMs)), report.medians.encodeMs);
  }
  const [a, b, r] = reports.map(report => report.medians), cpu = (a.encodeMs + r.encodeMs) / 2, gpu = (a.wholeGpuMs + r.wholeGpuMs) / 2;
  assert.equal(1 - b.encodeMs / cpu, pair.cpuEncodeGain); assert.equal(Math.abs(a.encodeMs - r.encodeMs) / cpu, pair.cpuDrift);
  assert.equal(Math.abs(a.wholeGpuMs - r.wholeGpuMs) / gpu, pair.gpuDrift);
  assert.ok(pair.cpuEncodeGain > .4 && pair.cpuDrift < .01 && pair.gpuDrift > .05);
  const cache = reports[1].beforeDispose.transport.bindingCache;
  assert.equal(cache.enabled, true); assert.equal(cache.ioBundles, 1); assert.equal(cache.opticalBundles, 1); assert.equal(cache.tileEntries, 135);
  assert.equal(cache.recordGroups, 810); assert.equal(cache.hits.records, 8910);
  assert.equal(reports[1].afterDispose.transport.bindingCache.tileEntries, 0);
  assert.equal(JSON.parse(await load('rejected-report.json')).schedulingAccepted, false);
});
