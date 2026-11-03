import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readPrimarySourcePacket } from '../tools/primary-source-packet.mjs';
import { buildPrimaryPointRootFixture, analyzePrimaryPointRootGpu, createPrimaryPointRootShader } from '../tools/primary-point-root-gpu.mjs';
import { createBracketedReliefRefinementWGSL } from '../shaders/webgpu/bracketed-relief-refinement.mjs';
const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const packet = readPrimarySourcePacket(gunzipSync(await readFile(new URL('../docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz', import.meta.url))));
const frames = await Promise.all(['on', 'off'].map(mode => json('../docs/evidence/primary-hit-grid-2026-11-03/' + mode + '-4000.json')));
const build = options => buildPrimaryPointRootFixture(packet, ...frames, options);

test('GPU wrapper retains production camera ray and exact shared local refiner', async () => {
  const code = await createPrimaryPointRootShader({ refinement: 'secant' });
  assert.ok(code.includes(createBracketedReliefRefinementWGSL()));
  assert.match(code, /let rdIdeal = normalize\(forward \+ baseUv.x \* fovScale \* right \+ baseUv.y \* fovScale \* up\)/);
  assert.match(code, /globalReliefField\(ro \+ rd \* t\)/);
  assert.match(code, /for \(var i = 0; i < 4;/);
  assert.doesNotMatch(code, /for\(var i=0;i<24;/);
  await assert.rejects(createPrimaryPointRootShader({ refinement: 'fake' }), /method/);
});
for (const [name, refinement, range] of [['positive', 'bisect', [.0007, .001]], ['secant', 'secant', [.001, .002]]]) {
  test(`actual ${name} GPU report retains complete diagnostic and measured errors, not scene acceptance`, async () => {
    const built = await build({ refinement });
    const recorded = await json('../docs/evidence/primary-point-root-2026-11-03/' + name + '/fixture.json');
    assert.deepEqual(recorded, built.fixture);
    const report = await json('../docs/evidence/primary-point-root-2026-11-03/' + name + '/report.json');
    const result = analyzePrimaryPointRootGpu(report, packet, built);
    assert.equal(result.ok, true); assert.equal(result.count, 256);
    assert.match(result.scope, /no full-scene nearest\/quality\/performance acceptance/);
    assert.ok(result.maximumSeedErrorMeters > .76 && result.maximumSeedErrorMeters < .78);
    assert.ok(result.maximumCanonicalErrorMeters > .05 && result.maximumCanonicalErrorMeters < .06);
    assert.ok(result.maximumRefinedErrorMeters > range[0] && result.maximumRefinedErrorMeters < range[1]);
    report.words[8] = 0;
    assert.equal(analyzePrimaryPointRootGpu(report, packet, built).ok, false);
  });
}
test('actual completed omitted-field GPU dispatch cannot pass the diagnostic', async () => {
  const built = await build({ omitField: true });
  const report = await json('../docs/evidence/primary-point-root-2026-11-03/omitted/report.json');
  assert.equal(report.status, 'PASS'); assert.equal(report.completionRecords, 256);
  const result = analyzePrimaryPointRootGpu(report, packet, built);
  assert.equal(result.ok, false); assert.equal(result.count, 0); assert.equal(result.errors.length, 256);
  await assert.rejects(async () => analyzePrimaryPointRootGpu({ ...report, words: report.words.slice(1) }, packet, built), /completion/);
});
test('both full GPU diagnostic wrappers validate through Naga, not an image/FPS check', {
  skip: !process.env.AIR_WGSL_VALIDATOR || !existsSync(process.env.AIR_WGSL_VALIDATOR),
}, async () => {
  for (const refinement of ['bisect', 'secant']) {
    const code = await createPrimaryPointRootShader({ refinement });
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: code, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});
