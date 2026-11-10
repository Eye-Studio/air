import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unpackSolarShellEvidence, verifySolarShellRejection } from '../tools/helpers/solar-shell-evidence.mjs';

const text = await readFile(new URL('../docs/evidence/solar-shell-day-frame-20261110/rejection.json.gz.base64', import.meta.url), 'utf8');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(Buffer.from(text.trim(), 'base64')), '7fa5fa842fab9c89b48bc2e5ccb6f7d5b78ad99c2c588a44c17323f0166dd8d7');
const { capsule, read } = unpackSolarShellEvidence(text);

test('all retained source/timing pins and explicit omitted physical inventories authenticate', () => {
  for (const name of Object.keys(capsule.entries)) read(name);
  const report = JSON.parse(read('probe/report.json'));
  for (const [name, pin] of Object.entries(report.pins)) {
    const entry = capsule.entries['probe/' + name] ?? capsule.omitted['probe/' + name]; assert.ok(entry, name);
    assert.deepEqual({ bytes: entry.bytes, sha256: entry.sha256 }, pin, name);
  }
  assert.ok(capsule.omitted['probe/scene-18.bin']);
  assert.ok(Object.keys(capsule.entries).filter(name => /^probe\/queued-profile-.*\.bin$/.test(name)).length === 512);
});

test('independent timestamp decoding preserves the rejected full-core cost result', async () => {
  const summary = await verifySolarShellRejection(read); assert.deepEqual(summary, capsule.summary);
  assert.equal(summary.decision, 'rejected'); assert.equal(summary.changedSources, 4);
  assert.deepEqual(summary.comparisons.map(row => [row.baselineMs, row.candidateMs]),
    [[14.680064, 17.334272], [14.614528, 17.104896]]);
  const changed = (name, transform) => key => key === name ? transform(read(key)) : read(key);
  await assert.rejects(verifySolarShellRejection(changed('probe/frame.bin', bytes => {
    const b = Buffer.from(bytes); b.writeFloatLE(0, 43 * 4); return b;
  })));
  await assert.rejects(verifySolarShellRejection(changed('probe/queued-profile.json', bytes => {
    return Buffer.from(JSON.stringify(JSON.parse(bytes).slice(1)));
  })));
  const tick = Object.keys(capsule.entries).find(name => name.startsWith('probe/queued-profile-resident-16-') && name.endsWith('grouped.bin'));
  await assert.rejects(verifySolarShellRejection(changed(tick, bytes => {
    const b = Buffer.from(bytes); b.writeBigUInt64LE(0n, 8); return b;
  })));
});
