import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { diagnoseCapturedSphericalPrefix } from '../tools/diagnose-captured-spherical-prefix.mjs';
import { buildCapturedPointRootFixture, analyzeCapturedPointRootReport } from '../tools/captured-point-root-fixture.mjs';
import { createPointRootQualificationShader } from '../tools/point-root-qualification-fixture.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');

test('captured prefix diagnostics reject unpinned or corrupted input before offsets', () => {
  for (const value of [null, new Uint8Array(0), new Uint8Array(1024)]) {
    assert.throws(() => diagnoseCapturedSphericalPrefix(value), /Authenticated/);
  }
});

test('origin-aware diagnostic preserves the previous authored-camera shader by default', async () => {
  assert.equal(hash(await createPointRootQualificationShader()), 'c048be2798f9ee4c3fc040e3bced17d4ee25333d5f33d7839fe039477405ad40');
  const code = await createPointRootQualificationShader({ origins: true });
  assert.match(code, /struct Query\{origin:vec4f,direction:vec4f,interval:vec4f\}/);
  assert.match(code, /intersectGlobalReliefDistance\(q.origin.xyz,rd/);
  assert.match(code, /globalReliefField\(q.origin.xyz\+rd\*t\)/);
});

test('GPU analyzer enforces fixture identity, finite markers and omission evidence', () => {
  const fixture = { cases: [{ name: 'one', count: 1, witnesses: [{ seed: 10, direction: { x: 0, y: 0, z: -1 },
    bracket: [9, 11], status: 'continuous-model-candidate', refinedDistance: 10.1 }] }], source: { capture: 'test' }, shaderSha256: 'shader' };
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'complete', errors: [], pipelineCreationMs: 5,
    source: fixture.source, shaderSha256: fixture.shaderSha256, fixtureSha256: hash(JSON.stringify(fixture, null, 2)),
    cases: [{ name: 'one', count: 1, omittedWords: 12, values: [10, 0, 0, 0, 1, -1, 10.1, 0, 1234567, 0, 10, 1] }] };
  const result = analyzeCapturedPointRootReport(report, fixture);
  assert.equal(result.qualified, 1); assert.equal(result.signFailures, 0); assert.equal(result.runtimeAdmission, false);
  for (const mutate of [r => r.errors.push('validation'), r => r.cases[0].values[8] = 0,
    r => r.cases[0].values[6] = NaN, r => r.cases[0].omittedWords = 0,
    r => r.fixtureSha256 = 'wrong', r => r.pipelineCreationMs = 0]) {
    const changed = structuredClone(report); mutate(changed);
    assert.throws(() => analyzeCapturedPointRootReport(changed, fixture), /identity|completion|marker/);
  }
  const sign = structuredClone(report); sign.cases[0].values[4] = -1;
  assert.equal(analyzeCapturedPointRootReport(sign, fixture).signFailures, 1, 'sign failure must remain visible, not become PASS');
});

test('actual captured rays remain authenticated and distinct from ideal-model qualification',
  { skip: !process.env.AIR_CAPTURE_FRAME75 }, async () => {
    const compressed = await readFile(process.env.AIR_CAPTURE_FRAME75);
    const result = diagnoseCapturedSphericalPrefix(new Uint8Array(gunzipSync(compressed)));
    assert.equal(result.gravityLeaves, 3418); assert.equal(result.idealQualified, 2771);
    assert.equal(result.storedFrame.count, 3405); assert.equal(result.storedFrame.reasons['prefix-not-strictly-decreasing'], 13);
    const built = await buildCapturedPointRootFixture(compressed);
    assert.equal(built.fixture.source.pinnedFunctions, 34); assert.equal(built.fixture.cases[0].count, 3418);
    assert.equal(built.buffers.rays.byteLength, 3418 * 48);
    assert.equal(built.fixture.shaderSha256, '215294d1c1412f9a0ad2d7cffdd542112f188247f67dd3d3f6c0f4d4f403d0f8');
    const changed = new Uint8Array(gunzipSync(compressed)); changed[changed.length - 1] ^= 1;
    assert.throws(() => diagnoseCapturedSphericalPrefix(changed), /Authenticated/);
  });
