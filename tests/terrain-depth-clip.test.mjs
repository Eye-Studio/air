import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createTerrainDepthClipFixture, analyzeTerrainDepthClip } from '../tools/terrain-depth-clip-fixture.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fixture = await createTerrainDepthClipFixture();
const pins = JSON.parse(readFileSync(new URL('../docs/evidence/terrain-depth-clip-pins-20261105.json', import.meta.url)));
const load = (kind, i) => gunzipSync(readFileSync(new URL(
  `../docs/evidence/terrain-depth-clip-${kind}-${i}-20261105.json.gz`, import.meta.url)));
const reports = fixture.groups.map((_, i) => JSON.parse(load('report', i)));

test('actual forward/reverse clipping, low-camera terrain and large-distance occlusion pass independent oracles', () => {
  for (let i = 0; i < fixture.groups.length; i++) {
    assert.equal(sha(load('plan', i)), pins.plans[i]);
    assert.equal(sha(load('report', i)), pins.reports[i]);
    assert.equal(load('plan', i).toString(), JSON.stringify(fixture.groups[i].plan));
  }
  const r = analyzeTerrainDepthClip(reports, fixture);
  assert.equal(r.clipDepthGeometryPass, true);
  assert.equal(r.positiveFailures, 0);
  assert.equal(r.outsideWrites, 0);
  assert.equal(r.restoredExact, true);
  assert.equal(r.expectedPixels, 6912);
  assert.equal(r.visiblePixels, 4704);
  assert.deepEqual(r.negativeFailures, { 'unclipped-control': 768, 'forward-large-control': 752 });
  assert.equal(r.coverage.behind, 0);
  assert.equal(r.coverage['near-cut'], 0);
  assert.equal(r.coverage['ground-far-cut'], 352);
  assert.equal(r.coverage['ground-reverse'], 256);
  assert.ok(r.maxLocalDistanceError < 1e-4);
  assert.ok(r.maxLargeDistanceError < .5);
  assert.ok(r.maxNormalError < 2e-4);
  assert.equal(r.ordinarySceneAccepted, false);
});

test('poisoned clipped hits, empty regions, omitted inputs and inert controls do not false-pass', () => {
  const rehash = v => { v.sha256 = sha(Uint32Array.from(v.words)); };
  const missing = structuredClone(reports); missing.pop();
  assert.throws(() => analyzeTerrainDepthClip(missing, fixture), /All clipping reports/);
  const wrongInput = structuredClone(reports); wrongInput[0].inputSha256 = '0'.repeat(64);
  assert.throws(() => analyzeTerrainDepthClip(wrongInput, fixture), /input-matched/);
  const poisoned = structuredClone(reports);
  poisoned[0].variants[0].words[3] = 0; rehash(poisoned[0].variants[0]);
  poisoned[0].variants[3].words = [...poisoned[0].variants[0].words];
  rehash(poisoned[0].variants[3]);
  const p = analyzeTerrainDepthClip(poisoned, fixture);
  assert.equal(p.restoredExact, true);
  assert.ok(p.positiveFailures > 0);
  assert.equal(p.clipDepthGeometryPass, false);
  const badEmpty = structuredClone(reports);
  badEmpty[0].variants[2].words[3] = 0x3f800000; rehash(badEmpty[0].variants[2]);
  const e = analyzeTerrainDepthClip(badEmpty, fixture);
  assert.equal(e.restoredExact, true);
  assert.ok(e.positiveFailures > 0);
  assert.equal(e.clipDepthGeometryPass, false);
  for (const [target, source] of [[2, [0, 0]], [4, [3, 0]]]) {
    const inert = structuredClone(reports), [run, variant] = source;
    inert[target].variants[0].words = [...inert[run].variants[variant].words];
    rehash(inert[target].variants[0]);
    const r = analyzeTerrainDepthClip(inert, fixture);
    assert.equal(r.restoredExact, true);
    assert.equal(r.negativeFailures[fixture.groups[target].name], 0);
    assert.equal(r.clipDepthGeometryPass, false);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('combined clipped canonical-camera WGSL validates through Naga', { skip: !validator || !existsSync(validator) }, () => {
  const result = spawnSync(validator, [], { input: fixture.groups[0].plan.wgsl,
    encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''));
});
