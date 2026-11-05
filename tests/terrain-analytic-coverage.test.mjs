import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createTerrainAnalyticFixture, analyzeTerrainAnalyticGeometry } from '../tools/terrain-analytic-fixture.mjs';
import { analyzeIndexedTerrainHits } from '../tools/indexed-terrain-hit-fixture.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { source: canonical } = await loadRayTransport('specular');
const triangle = canonical.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)[0];

test('expanded triangle coverage uses original vertices, analytic membership and geometric fragment depth', () => {
  const source = createTerrainAnalyticCoverageWGSL(triangle);
  assert.match(source, /@builtin\(instance_index\) triangle/);
  assert.match(source, /@interpolate\(flat\) a: vec3f/);
  assert.equal(source.split(triangle).length, 2);
  assert.match(source, /let distance = terrainIntersectTriangle\(0.0, 0.0, 0.0/);
  assert.throws(() => createTerrainAnalyticCoverageWGSL());
  assert.match(source, /let depth = clip.z \/ clip.w/);
  assert.match(source, /normalSquared < 3.4e38 && depth >= 0.0 && depth <= 1.0/);
  assert.doesNotMatch(source, /dpdx|dpdy|intersectGlobal|textureStore/);
});
const validator = process.env.AIR_WGSL_VALIDATOR;
test('analytic triangle coverage stages validate with Naga', { skip: !validator || !existsSync(validator) }, () => {
  const result = spawnSync(validator, [], { input: createTerrainAnalyticCoverageWGSL(triangle),
    encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''));
});

const loadEvidence = name => gunzipSync(readFileSync(new URL(
  `../docs/evidence/terrain-analytic-canonical-${name}-20261105.json.gz`, import.meta.url)));

test('actual GPU geometry matches exact nearest sets; old single-winner gate remains distinct', async () => {
  const fixture = await createTerrainAnalyticFixture(), plan = loadEvidence('plan'), raw = loadEvidence('report');
  assert.equal(sha(plan), '495d2f5c9245d107466fbf7e5e0ca73fffa3eac412558df6b77666d704454a54');
  assert.equal(sha(raw), '78bc8bf03d9a4f825de648e0e89bb7ae731cff1729ff5b4b85a11135bb30dece');
  assert.equal(plan.toString(), JSON.stringify(fixture.plan));
  const report = JSON.parse(raw), result = analyzeTerrainAnalyticGeometry(report, fixture);
  assert.equal(result.geometricNearestSetPass, true);
  assert.equal(result.invalidHits, 0);
  assert.equal(result.failures, 0);
  assert.equal(result.tiePixels, 96);
  assert.ok(result.maxNormalError < 2e-4);
  assert.ok(result.maxDistanceError < 1e-4);
  assert.equal(result.restoredExact, true);
  assert.equal(result.canonicalF32OwnershipAccepted, false);
  assert.throws(() => analyzeIndexedTerrainHits(report, fixture), /Hit oracle failed/);
});

test('nearest-set analyzer rejects missing, poisoned, inert and mismatched controls without expanding edges', async () => {
  const fixture = await createTerrainAnalyticFixture(), original = JSON.parse(loadEvidence('report'));
  const rehash = report => { report.variants[0].sha256 = sha(Uint32Array.from(report.variants[0].words)); };
  const edits = [
    r => { r.variants[0].words[3] = 0; },
    r => { r.variants[0].words[1] = 0; },
    r => { r.variants[0].words[0] = 0x7fc00000; },
    r => { r.variants[0].words[3] = 0x3f800000; },
  ];
  for (const [index, edit] of edits.entries()) {
    const altered = structuredClone(original); edit(altered); rehash(altered);
    altered.variants[3].words = [...altered.variants[0].words];
    altered.variants[3].sha256 = altered.variants[0].sha256;
    const result = analyzeTerrainAnalyticGeometry(altered, fixture);
    assert.equal(result.restoredExact, true);
    assert.ok((index === 0 || index === 2 ? result.invalidHits : result.failures) > 0);
    assert.equal(result.geometricNearestSetPass, false);
  }
  const missing = structuredClone(original); missing.variants.pop();
  assert.throws(() => analyzeTerrainAnalyticGeometry(missing, fixture), /Complete matching/);
  const missingWord = structuredClone(original); missingWord.variants[0].words.pop();
  assert.throws(() => analyzeTerrainAnalyticGeometry(missingWord, fixture), /Complete words/);
  const wrongSource = structuredClone(original); wrongSource.shaderSha256 = '0'.repeat(64);
  assert.throws(() => analyzeTerrainAnalyticGeometry(wrongSource, fixture), /Complete matching/);
  const errors = structuredClone(original); errors.errors.push('injected');
  assert.throws(() => analyzeTerrainAnalyticGeometry(errors, fixture), /Complete matching/);
  const inert = structuredClone(original);
  inert.variants[2].words = [...inert.variants[0].words];
  inert.variants[2].sha256 = inert.variants[0].sha256;
  const inertResult = analyzeTerrainAnalyticGeometry(inert, fixture);
  assert.equal(inertResult.restoredExact, true);
  assert.ok(inertResult.failures > 0);
  assert.equal(inertResult.geometricNearestSetPass, false);
  assert.equal(analyzeTerrainAnalyticGeometry(original, fixture).geometricNearestSetPass, true);
});
