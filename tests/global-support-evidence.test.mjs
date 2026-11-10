import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { verifyGlobalSupportEvidence } from '../tools/pack-global-support-evidence.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const archive = await readFile(new URL('../docs/evidence/solar-global-support-step-20261110/qualification.zip', import.meta.url));
assert.equal(sha(archive), '365a155bacf3c53c5956b34351aefbc340f43a0704c2e02d223f0715cf0ce522');
const files = unzipSync(archive), index = JSON.parse(Buffer.from(files['index.json']));
const read = async name => {
  const entry = index.entries[name]; assert.ok(entry, name);
  const bytes = Buffer.from(files['blobs/' + entry.sha256]);
  assert.equal(bytes.length, entry.bytes, name); assert.equal(sha(bytes), entry.sha256, name); return bytes;
};

test('Solar-only global support step preserves every physical output but misses both-cohort five-percent gate', async () => {
  const result = await verifyGlobalSupportEvidence(read);
  assert.deepEqual(result, JSON.parse(Buffer.from(files['summary.json'])));
  assert.equal(result.changedSources, 1); assert.equal(result.equalBuffers, 112);
  assert.ok(result.comparisons.every(row => row.reduction > .03 && row.reduction < .05));
});

test('rehashed false source, image or timing evidence is rejected', async () => {
  for (const [name, change] of [
    ['single-point-v3-global-support-step-specularSolarLighting.wgsl', b => Buffer.from(b.toString().replace('f > 0.05', 'f > -1000.0'))],
    ['resident-single-point-v3-global-support-step-0-9.bin', b => { b[0] ^= 1; return b; }],
    ['queued-profile-resident-20-single-point-v3-global-support-step-grouped.bin', b => { b.writeBigUInt64LE(0n, 8); return b; }],
  ]) {
    const changed = change(Buffer.from(await read('probe/' + name)));
    const report = JSON.parse(await read('probe/report.json'));
    report.pins[name] = { bytes: changed.length, sha256: sha(changed) };
    await assert.rejects(verifyGlobalSupportEvidence(key => key === 'probe/' + name ? Promise.resolve(changed)
      : key === 'probe/report.json' ? Promise.resolve(Buffer.from(JSON.stringify(report))) : read(key)));
  }
});

test('all-pass scope qualifies both frozen-core cost gates with exact complete images', async () => {
  const bytes = await readFile(new URL('../docs/evidence/all-global-support-step-20261110/qualification.zip', import.meta.url));
  assert.equal(sha(bytes), 'c1bdd2a510571f9163b5516dd18d260b077ef1c0642f718373617d7175a6fa8b');
  const content = unzipSync(bytes), inventory = JSON.parse(Buffer.from(content['index.json']));
  const result = await verifyGlobalSupportEvidence(async name => {
    const entry = inventory.entries[name]; assert.ok(entry, name);
    const data = Buffer.from(content['blobs/' + entry.sha256]);
    assert.equal(data.length, entry.bytes, name); assert.equal(sha(data), entry.sha256, name); return data;
  });
  assert.deepEqual(result, JSON.parse(Buffer.from(content['summary.json'])));
  assert.equal(result.allPasses, true); assert.ok(result.changedSources >= 3);
  assert.equal(result.equalBuffers, 112);
  assert.ok(result.comparisons.every(row => row.reduction >= .05));
  const variants = Object.values(result.profiles);
  for (let i = 0; i < 2; i++) {
    assert.ok(variants[1].rows[i].groupedDistribution.p90Ms < variants[0].rows[i].groupedDistribution.p90Ms);
  }
  for (const variant of variants) for (const row of variant.rows) {
    const d = row.groupedDistribution;
    assert.ok(Math.abs(d.lastHalfMedianMs / d.firstHalfMedianMs - 1) <= .05);
  }
});
