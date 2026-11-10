import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { verifySolarWorkEvidence } from '../tools/pack-solar-work-evidence.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const archive = await readFile(new URL('../docs/evidence/current-solar-work-20261110/qualification.zip', import.meta.url));
assert.equal(sha(archive), '0b9ac513f418df64f0256fb8bda210ed82804eaf68cd3be647046c4243cf7496');
const files = unzipSync(archive), index = JSON.parse(Buffer.from(files['index.json']));
const read = async name => {
  const entry = index.entries[name]; assert.ok(entry, name);
  const bytes = Buffer.from(files['blobs/' + entry.sha256]);
  assert.equal(bytes.length, entry.bytes, name); assert.equal(sha(bytes), entry.sha256, name); return bytes;
};

test('actual dedicated integer scopes retain every physical buffer and deterministic repeated records', async () => {
  const summary = await verifySolarWorkEvidence(read);
  assert.deepEqual(summary, JSON.parse(Buffer.from(files['summary.json'])));
  assert.equal(summary.equalBuffers, 84);
  assert.deepEqual(summary.summary.resident.calls, [11469, 50584, 50584, 607008]);
  assert.deepEqual(summary.summary.resident.steps, [105838, 739407, 404672, 105366]);
  for (const row of Object.values(summary.summary)) {
    assert.equal(row.activePixels, 63028); assert.deepEqual(row.maxima, [10, 461, 8, 1024]);
    assert.deepEqual(row.atLimit, [0, 0, 0, 2]);
    assert.deepEqual(row.hotPixels.slice(0, 2).map(p => [p.x, p.y]), [[350, 273], [412, 251]]);
  }
});

test('rehashed changed physical images or partial integer stores still reject', async () => {
  for (const [name, change] of [
    ['resident-single-point-v3-solar-work-0-9.bin', bytes => { bytes[0] ^= 1; }],
    ['resident-solar-work-0.bin', bytes => { bytes.writeUInt32LE(0, (273 * 512 + 350) * 64 + 48); }],
  ]) {
    const changed = Buffer.from(await read('probe/' + name)); change(changed);
    const report = JSON.parse(await read('probe/report.json'));
    report.pins[name] = { bytes: changed.length, sha256: sha(changed) };
    await assert.rejects(verifySolarWorkEvidence(key => key === 'probe/' + name ? Promise.resolve(changed)
      : key === 'probe/report.json' ? Promise.resolve(Buffer.from(JSON.stringify(report))) : read(key)));
  }
});
