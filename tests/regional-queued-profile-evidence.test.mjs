import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { summarizeRegionalProfile } from '../tools/helpers/regional-profile.mjs';
import { loadRegionalReferenceCapture } from '../tools/helpers/regional-reference-capture.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = await readFile(new URL('../docs/evidence/regional-queued-cost-20261110/qualification.zip', import.meta.url));
assert.equal(sha(bytes), '9539f9333aa61d0ddaa7de6f6b6b826a02f37e5e5dc28c54698fee075c7ebe15');
const zip = unzipSync(bytes), index = JSON.parse(Buffer.from(zip['index.json']));
const get = name => {
  const pin = index.entries[name]; assert.ok(pin, name);
  const b = Buffer.from(zip['blobs/' + pin.sha256]); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); return b;
};
const rows = JSON.parse(get('probe/queued-profile.json'));
const options = { samples: 64, warmup: 16, prefix: 'queued-profile' };
const read = async name => get('probe/' + name);
test('queued selected frame preserves complete output and authenticates all 256 raw timing records', async () => {
  const owner = JSON.parse(get('owner.json')), report = JSON.parse(get('probe/report.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(JSON.parse(get('probe/source-root.json')).revision, 'f6d511377e2ae4095e706d3250343d7341125de8');
  for (const [name, pin] of Object.entries(report.pins)) {
    const b = get('probe/' + name); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256);
  }
  const summary = await summarizeRegionalProfile(rows, read, options);
  assert.deepEqual(summary, JSON.parse(get('summary.json')).queuedProfile);
  assert.equal(summary.rows[0].samplesPerMode, 48);
  assert.equal(summary.rows[0].groupedMedianMs, 2.424832);
  assert.equal(summary.rows[0].groupedDistribution.p90Ms, 2.818048);
  const reference = await loadRegionalReferenceCapture(new URL('../docs/evidence/regional-reflection-frame-20261110/qualification.zip', import.meta.url));
  for (const terrain of ['resident', 'relief-only']) for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
    assert.deepEqual(get(`probe/queued-final-${terrain}-${binding}.bin`), reference.get(`${terrain}-full-0-${binding}.bin`));
  }
});
test('queued warmup, full sample tail and profiling mode must not be relabeled after observing costs', async () => {
  const bad = structuredClone(rows); bad[0].warmup = false;
  await assert.rejects(summarizeRegionalProfile(bad, read, options));
  await assert.rejects(summarizeRegionalProfile(rows.slice(4), read, options));
  await assert.rejects(summarizeRegionalProfile(rows, read, { ...options, warmup: 17 }));
  await assert.rejects(summarizeRegionalProfile(rows, read));
});
