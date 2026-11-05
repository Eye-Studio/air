import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createTerrainPrimaryCameraFixture, analyzeTerrainPrimaryCamera } from '../tools/terrain-primary-camera-fixture.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fixture = await createTerrainPrimaryCameraFixture();
const load = (kind, index) => gunzipSync(readFileSync(new URL(
  `../docs/evidence/terrain-primary-camera-${kind}-${index}-20261105.json.gz`, import.meta.url)));
const reports = [0, 1].map(i => JSON.parse(load('bound-report', i)));
const planPins = ['52aaf4b48b6cd3300d20f3feac842cdcbe997f9b3664ecec168808bf9e90fb46',
  '26fb2be0485ddf0d0a76355665d52fdb60843ca5d2c21450a6b48def204a1a05'];
const reportPins = ['f51bedd57f44ddf115ce2baaf6e026b783325b8fa7511503641cba6ba0a4523f',
  '731ac45b7c482ad5cb4c977cd9950bfc2c22090d7dc532c53cba672e247ace83'];

test('actual canonical primary rays cover all phases and moved/rolled right eye without leaking', () => {
  for (let i = 0; i < 2; i++) {
    assert.equal(sha(load('plan', i)), planPins[i]);
    assert.equal(sha(load('bound-report', i)), reportPins[i]);
    assert.equal(load('plan', i).toString(), JSON.stringify(fixture.plans[i]));
  }
  const result = analyzeTerrainPrimaryCamera(reports, fixture);
  assert.equal(result.primaryCameraGeometryPass, true);
  assert.equal(result.positivePixels, 5376);
  assert.equal(result.positiveHoles, 0);
  assert.equal(result.positiveFailures, 0);
  assert.equal(result.outsideWrites, 0);
  assert.equal(result.negativeFailures, 768);
  assert.equal(result.restoredExact, true);
  assert.equal(result.canonicalBodyOwnershipAccepted, false);
});

test('missing camera cases, source drift, holes and eye leakage cannot hide behind restore inequality', () => {
  assert.throws(() => analyzeTerrainPrimaryCamera(reports.slice(0, 1), fixture), /All camera reports/);
  const drift = structuredClone(reports); drift[0].shaderSha256 = '0'.repeat(64);
  assert.throws(() => analyzeTerrainPrimaryCamera(drift, fixture), /source-matched/);
  const changedUniforms = structuredClone(fixture);
  changedUniforms.plans[0].variants[0].meshes[0].camera_uniforms[0] += 1;
  assert.throws(() => analyzeTerrainPrimaryCamera(reports, changedUniforms), /source-matched/);
  const unbound = [0, 1].map(i => JSON.parse(load('report', i)));
  assert.throws(() => analyzeTerrainPrimaryCamera(unbound, fixture), /source-matched/);
  const missing = structuredClone(reports); missing[0].variants[0].words.pop();
  assert.throws(() => analyzeTerrainPrimaryCamera(missing, fixture), /Complete camera words/);
  const rehash = v => { v.sha256 = sha(Uint32Array.from(v.words)); };
  const hole = structuredClone(reports); hole[0].variants[0].words[3] = 0; rehash(hole[0].variants[0]);
  const holeResult = analyzeTerrainPrimaryCamera(hole, fixture);
  assert.equal(holeResult.restoredExact, true);
  assert.ok(holeResult.positiveHoles > 0);
  assert.equal(holeResult.primaryCameraGeometryPass, false);
  const leak = structuredClone(reports); leak[0].variants[0].words[(32 * 4) + 3] = 0x3f800000;
  rehash(leak[0].variants[0]);
  const leakResult = analyzeTerrainPrimaryCamera(leak, fixture);
  assert.equal(leakResult.restoredExact, true);
  assert.equal(leakResult.outsideWrites, 1);
  assert.equal(leakResult.primaryCameraGeometryPass, false);
  const inert = structuredClone(reports);
  inert[1].variants[2].words = [...inert[1].variants[1].words]; rehash(inert[1].variants[2]);
  const inertResult = analyzeTerrainPrimaryCamera(inert, fixture);
  assert.equal(inertResult.restoredExact, true);
  assert.equal(inertResult.negativeFailures, 0);
  assert.equal(inertResult.primaryCameraGeometryPass, false);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('combined camera, original triangle and analytic raster WGSL passes Naga',
  { skip: !validator || !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: fixture.plans[0].wgsl, encoding: 'utf8',
      timeout: 30000, windowsHide: true });
    assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''));
  });
