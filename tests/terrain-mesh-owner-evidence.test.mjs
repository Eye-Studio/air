import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const receipt = JSON.parse(readFileSync(new URL('../docs/evidence/terrain-mesh-owner-webgpu-20261105-v2.json', import.meta.url)));

test('retained browser GPU ownership receipt binds source and distinguishes runtime from performance', () => {
  assert.equal(receipt.schema, 1);
  assert.equal(Object.keys(receipt.sources).length, 4);
  for (const [path, hash] of Object.entries(receipt.sources)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL('../' + path, import.meta.url))).digest('hex'), hash);
  }
  const r = receipt.result;
  assert.equal(r.pass, true);
  assert.equal(r.adapter.vendor, 'nvidia');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.actual, [0,0,-2,1,1,0,-2,1,0,1,-2,1,10,0,-2,1,11,0,-2,1,10,1,-2,1]);
  assert.equal(r.stats.allocations, 2);
  assert.equal(r.stats.destructions, 2);
  assert.equal(r.stats.cacheHits, 5);
  for (const name of ['bytes', 'resources', 'pendingCompletions', 'frameLeases', 'failures']) assert.equal(r.stats[name], 0);
  assert.equal(r.ordinarySceneAccepted, false);
  assert.equal(r.performanceAccepted, false);
});
