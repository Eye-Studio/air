import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const sha = b => createHash('sha256').update(b).digest('hex');
async function archive(name) {
  const root = new URL(`../docs/evidence/${name}/`, import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root)));
  async function load(name) {
    const p = index.artifacts[name]; assert.ok(p, name);
    const url = new URL(p.file, root);
    assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url);
    assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
    const raw = p.compressed ? gunzipSync(stored) : stored;
    assert.equal(raw.length, p.bytes); assert.equal(sha(raw), p.sha256); return raw;
  }
  return { root, index, load };
}

test('receiver-domain successor authenticates actual 105 readbacks and all 74 sample payloads against baseline', async () => {
  const current = await archive('optical-receiver-domain-live-20261108');
  const baseline = await archive('optical-live-graph-20261108');
  assert.equal(current.index.mode, 'optical-live');
  for (const name of Object.keys(current.index.artifacts)) await current.load(name);
  const report = JSON.parse(await current.load('report.json'));
  const prior = JSON.parse(await baseline.load('report.json'));
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.characterInputMode, 'managed'); assert.equal(report.frames, 74);
  assert.equal(report.characterInputsAfter.bytes, 0);
  for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
  const readbacks = Object.keys(current.index.artifacts).filter(name => /^frame\d+-(sample|guide|normal|motion|mask|mean|display)\.bin$/.test(name));
  assert.equal(readbacks.length, 105);
  for (const name of readbacks) assert.deepEqual(await current.load(name), await baseline.load(name), name);
  const samples = await current.load('static-samples.bin');
  const stride = 96 * 64 * 8;
  assert.equal(samples.length, 64 * stride); assert.equal(report.records.length, 74);
  for (let f = 0; f < 74; f++) {
    const bytes = f < 64 ? samples.subarray(f * stride, (f + 1) * stride) : await current.load(`frame${f + 1}-sample.bin`);
    assert.equal(bytes.length, stride);
    assert.equal(sha(bytes), report.records[f].sampleSha256);
    assert.equal(sha(bytes), prior.records[f].sampleSha256);
  }
  // Authenticate the exact newly executed planner dependency, not counters alone.
  for (const [path, p] of Object.entries(current.index.sources)) {
    const bytes = await readFile(new URL(p.file, current.root));
    assert.equal(bytes.length, p.bytes); assert.equal(sha(bytes), p.sha256);
    assert.equal((await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'),
      bytes.toString().replaceAll('\r\n', '\n'), path);
  }
});
