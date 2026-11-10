import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { verifySunlessFrame } from '../tools/pack-sunless-frame-evidence.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const summaries = {};
for (const [mode, pin, power] of [
  ['zero', '992b6bc980caee00308015124d580d7d5163c42a2ed0636bdcbd32a1f21b5d4f', 0],
  ['enabled', '6d75d51e13b614ad4e16de565ca90c200946e2cb70ce8a3e1f9fdcb49cc9c934', 36],
]) test(`actual ${mode}-source paired full-core frames and raw timestamps remain reproducible`, async () => {
  const bytes = await readFile(new URL(`../docs/evidence/sunless-point-${mode}-frame-20261110/qualification.zip`, import.meta.url));
  assert.equal(hash(bytes), pin);
  const files = unzipSync(bytes), index = JSON.parse(Buffer.from(files['index.json']));
  const read = async name => {
    const entry = index.entries[name]; assert.ok(entry, name);
    const blob = Buffer.from(files['blobs/' + entry.sha256]);
    assert.equal(blob.length, entry.bytes, name); assert.equal(hash(blob), entry.sha256, name); return blob;
  };
  const summary = await verifySunlessFrame(read);
  assert.deepEqual(summary, JSON.parse(Buffer.from(files['summary.json'])));
  assert.equal(summary.power, power); assert.equal(summary.equalBuffers, 112);
  summaries[mode] = summary;
  // Even updating a captured image's own pin cannot certify mismatching frames.
  const key = 'resident-single-point-v3-sunless-atmosphere-0-9.bin';
  const changed = Buffer.from(await read('probe/' + key)); changed[0] ^= 1;
  const report = JSON.parse(await read('probe/report.json'));
  report.pins[key] = { bytes: changed.length, sha256: hash(changed) };
  await assert.rejects(verifySunlessFrame(name => name === 'probe/' + key ? Promise.resolve(changed)
    : name === 'probe/report.json' ? Promise.resolve(Buffer.from(JSON.stringify(report))) : read(name)), /differ|equal|match/i);
});

test('fixed zero-source gain, enabled nonregression and drift gates pass together', () => {
  assert.ok(summaries.zero && summaries.enabled);
  assert.ok(summaries.zero.comparisons.every(row => row.reduction >= .05));
  const original = 'single-point-v3', candidate = original + '-sunless-atmosphere';
  for (const summary of Object.values(summaries)) for (const variant of [original, candidate]) {
    for (const row of summary.profiles[variant].rows) {
      const d = row.groupedDistribution;
      assert.ok(Math.max(d.firstHalfMedianMs, d.lastHalfMedianMs) / Math.min(d.firstHalfMedianMs, d.lastHalfMedianMs) <= 1.05);
    }
  }
  for (let i = 0; i < 2; i++) {
    const baseline = summaries.enabled.profiles[original].rows[i];
    const next = summaries.enabled.profiles[candidate].rows[i];
    assert.ok(next.groupedMedianMs <= baseline.groupedMedianMs * 1.02);
    assert.ok(next.groupedDistribution.p90Ms <= baseline.groupedDistribution.p90Ms * 1.05);
  }
});
