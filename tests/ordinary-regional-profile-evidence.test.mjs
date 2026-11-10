import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { summarizeRegionalProfile } from '../tools/helpers/regional-profile.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const cases = [
  ['ordinary-regional-cost-20261110', '3bd6ddb71c21ba6c65fa90018a6998af7f7123c99afe1a6c8e0fb6d2a40af4ec', 4574],
  ['ordinary-close-cost-20261110', '4422f8bad78d27e85b5c81de91e0d3637c1510f3c2076458544aeec663c851f3', 63711],
];
for (const [folder, hash, spheres] of cases) test(folder + ' authenticates multi-tile timing without claiming a full reference', async () => {
  const raw = await readFile(new URL('../docs/evidence/' + folder + '/qualification.zip', import.meta.url));
  assert.equal(sha(raw), hash);
  const zip = unzipSync(raw), index = JSON.parse(Buffer.from(zip['index.json']));
  const get = name => {
    const pin = index.entries[name]; assert.ok(pin, name);
    const b = Buffer.from(zip['blobs/' + pin.sha256]); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); return b;
  };
  const owner = JSON.parse(get('owner.json')), report = JSON.parse(get('probe/report.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.profileOnly, true); assert.equal(report.reference, null);
  assert.equal(report.width, 512); assert.equal(report.height, 320);
  for (const [name, pin] of Object.entries(report.pins)) {
    const b = get('probe/' + name); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256);
  }
  const summary = JSON.parse(get('summary.json'));
  assert.equal(summary.comparison, 'regional-self-repeat/not-full-reference');
  const rows = JSON.parse(get('probe/queued-profile.json'));
  assert.deepEqual(await summarizeRegionalProfile(rows, async name => get('probe/' + name),
    { samples: 64, warmup: 16, prefix: 'queued-profile' }), summary.queuedProfile);
  assert.equal(summary.queuedProfile.profiledPassCount, 23);
  for (const terrain of ['resident', 'relief-only']) {
    const witness = report.witnesses.find(w => w.terrain === terrain);
    assert.equal(witness.spheres, spheres); assert.equal(witness.scratchScope, 'last-tile-only/not-full-view-witness');
    assert.equal(witness.active, undefined);
    for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
      const baseline = get(`probe/${terrain}-regional-v1-0-${binding}.bin`);
      assert.equal(baseline.length, 512 * 320 * (binding === 0 ? 16 : 8));
      for (const sample of [1, 2]) assert.deepEqual(get(`probe/${terrain}-regional-v1-${sample}-${binding}.bin`), baseline);
      assert.deepEqual(get(`probe/queued-final-${terrain}-${binding}.bin`), baseline);
    }
    const local = summary.controls.find(c => c.terrain === terrain && c.stage === 'specularLighting');
    assert.equal(local.failedRgb, 0); assert.equal(local.expectedInactiveLocal, true);
    for (const stage of ['specularExpand', 'specularSolarLighting', 'specularCompose']) {
      assert.ok(summary.controls.find(c => c.terrain === terrain && c.stage === stage).failedRgb > 100);
    }
  }
});
