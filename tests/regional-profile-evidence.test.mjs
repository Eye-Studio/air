import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { summarizeRegionalProfile } from '../tools/helpers/regional-profile.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = await readFile(new URL('../docs/evidence/regional-leaf-cost-20261110/qualification.zip', import.meta.url));
assert.equal(sha(bytes), '950afdeb98043e0c550fb189c1988dd71d32764e04e9898b55423e8e670b8197');
const zip = unzipSync(bytes), index = JSON.parse(Buffer.from(zip['index.json']));
const get = name => {
  const pin = index.entries[name]; assert.ok(pin, name);
  const b = Buffer.from(zip['blobs/' + pin.sha256]); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); return b;
};
const rows = JSON.parse(get('probe/profile.json'));
test('actual selected GPU leaf timings preserve balanced warmup and match raw timestamp readbacks', async () => {
  const owner = JSON.parse(get('owner.json')), report = JSON.parse(get('probe/report.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(JSON.parse(get('probe/source-root.json')).revision, 'f6d511377e2ae4095e706d3250343d7341125de8');
  for (const [name, pin] of Object.entries(report.pins)) {
    const b = get('probe/' + name); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256);
  }
  const summary = await summarizeRegionalProfile(rows, async name => get('probe/' + name));
  assert.deepEqual(summary, JSON.parse(get('summary.json')).profile);
  assert.equal(summary.kind, 'specular-leaves');
  assert.equal(summary.rows[0].groupedMedianMs, 3.801088);
  assert.equal(summary.rows[0].samplesPerMode, 16);
});
test('invented timing, missing tail, duplicate samples and reassigned raw file cannot pass profile verification', async () => {
  const read = async name => get('probe/' + name), clone = () => structuredClone(rows);
  const wrong = clone(); wrong[0].totalMs += 1;
  await assert.rejects(summarizeRegionalProfile(wrong, read));
  await assert.rejects(summarizeRegionalProfile(rows.slice(1), read));
  const duplicate = clone(); duplicate[1] = duplicate[0];
  await assert.rejects(summarizeRegionalProfile(duplicate, read));
  const reassigned = clone(); reassigned[1].file = reassigned[0].file;
  await assert.rejects(summarizeRegionalProfile(reassigned, read));
});
