import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { summarizeReports } from '../tools/summarize-optical-scheduling.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
async function archive(name) {
  const root = new URL(`../docs/evidence/optical-scheduling-${name}-20261108/`, import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root)));
  async function load(name) {
    const pin = index.artifacts[name]; assert.ok(pin, name);
    const url = new URL(pin.file, root);
    assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url);
    assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
    const raw = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
    return raw;
  }
  const report = JSON.parse(await load('report.json'));
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.equal(index.artifacts[name]?.bytes, pin.bytes);
    assert.equal(index.artifacts[name]?.sha256, pin.sha256);
    await load(name);
  }
  // These are historical executed sources, including the rejected Sun policy.
  // They must remain authentic, not be relabelled as current runtime sources.
  for (const pin of Object.values(index.sources)) {
    const bytes = await readFile(new URL(pin.file, root));
    assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
  }
  const raw = await load('gpu-timestamps.bin');
  assert.equal(raw.length, 64 * 256);
  for (let f = 0; f < 64; f++) {
    const first = raw.readBigUInt64LE(f * 256), last = raw.readBigUInt64LE(f * 256 + 8);
    assert.ok(last > first); assert.equal(Number(last - first), report.gpuTimesNs[f]);
  }
  assert.equal(report.afterDispose.graph.retainedBytes, 0);
  assert.equal(report.characterInputsAfter.bytes, 0);
  return { report, index, load };
}

for (const experiment of ['capacity', 'solar']) {
  test(`retained ${experiment} A/B/A derives timing gates and sixty exact controls from raw execution`, async () => {
    const runs = [];
    for (const label of ['a', 'b', 'a2']) runs.push(await archive(`${experiment}-${label}`));
    const result = summarizeReports(runs.map(r => r.report));
    let comparisons = 0;
    for (const f of [1, 16, 32, 48, 64]) {
      const names = [...['scene', 'focus', 'resolved', 'bvh', 'uniform'].map(k => `frame${f}-${k}.bin`), `frame${f}.png`];
      for (const name of names) {
        const a = await runs[0].load(name);
        for (const run of runs.slice(1)) { assert.deepEqual(await run.load(name), a); comparisons++; }
      }
    }
    assert.equal(comparisons, 60);
    assert.equal(result.sampleFrames.length, 55);
    assert.equal(result.CPURecordingAccepted, true);
    if (experiment === 'capacity') {
      assert.equal(result.gpuSpeedupAccepted, true);
      assert.ok(result.gpu.gain > .29 && result.gpu.gain < .30);
      assert.ok(result.cpu.gain > .33 && result.cpu.gain < .34);
      assert.ok(result.gpu.drift < .04);
      const shaders = Object.keys(runs[0].report.pins).filter(n => n.endsWith('.wgsl'));
      assert.ok(shaders.length > 20);
      for (const name of shaders) for (const run of runs.slice(1))
        assert.deepEqual(await run.load(name), await runs[0].load(name), name);
      assert.deepEqual(runs.map(r => r.report.beforeDispose.graph.transport.recordBytes), [6225920, 24903680, 6225920]);
    } else {
      assert.equal(result.gpuSpeedupAccepted, false);
      assert.ok(result.gpu.drift > .09);
      assert.ok(result.gpu.gain < 0);
      const source = runs[1].index.sources['shaders/webgpu/aperture-direct-solar-elision.mjs'];
      assert.ok(source, 'rejected implementation remains available offline');
    }
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(result[flag], false);
  });
}
