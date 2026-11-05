import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createTerrainResidentOriginFixture, analyzeTerrainResidentOrigin } from '../tools/terrain-resident-origin-fixture.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fixture = await createTerrainResidentOriginFixture();
const pins = JSON.parse(readFileSync(new URL('../docs/evidence/terrain-resident-origin-pins-20261105.json', import.meta.url)));
const load = (kind, i) => gunzipSync(readFileSync(new URL(`../docs/evidence/terrain-resident-origin-${kind}-${i}-20261105.json.gz`, import.meta.url)));
const reports = fixture.groups.map((_, i) => JSON.parse(load('report', i)));

test('actual GPU origin-relative movement passes geometry but rebase word equality remains rejected', () => {
  fixture.groups.forEach((g, i) => {
    assert.equal(sha(load('plan', i)), pins.plans[i]);
    assert.equal(sha(load('report', i)), pins.reports[i]);
    assert.equal(load('plan', i).toString(), JSON.stringify(g.plan));
  });
  const result = analyzeTerrainResidentOrigin(reports, fixture);
  assert.equal(result.positiveFailures, 0);
  assert.equal(result.outsideWrites, 0);
  assert.equal(result.visiblePixels, 1024);
  assert.ok(result.maxLocalDistanceError < 1e-4);
  assert.ok(result.maxNormalError < 2e-4);
  assert.equal(result.movedChangesImage, true);
  assert.equal(result.movedKeepsGeometry, true);
  assert.equal(reports[0].variants[0].sha256, reports[0].variants[3].sha256);
  assert.notEqual(reports[0].variants[0].sha256, reports[0].variants[2].sha256);
  assert.equal(result.restoredExact, false);
  assert.equal(result.residentOriginPass, false);
  assert.deepEqual(result.negativeFailures, { 'offset-omitted': 256 });
  assert.equal(result.ordinarySceneAccepted, false);
  assert.equal(result.allocationReuseAccepted, false);
});

test('report binding and altered hit words cannot pass the resident geometry check', () => {
  const badInput = structuredClone(reports); badInput[0].inputSha256 = '0'.repeat(64);
  assert.throws(() => analyzeTerrainResidentOrigin(badInput, fixture), /input-matched/);
  const poisoned = structuredClone(reports);
  const words = poisoned[0].variants[0].words;
  const hit = words.findIndex((value, i) => i % 4 === 3 && value !== 0);
  assert.ok(hit >= 0);
  words[hit] = 0;
  poisoned[0].variants[0].sha256 = sha(Uint32Array.from(poisoned[0].variants[0].words));
  assert.ok(analyzeTerrainResidentOrigin(poisoned, fixture).positiveFailures > 0);
});
