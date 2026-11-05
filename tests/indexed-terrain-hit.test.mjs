import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createIndexedTerrainHitWGSL } from '../shaders/webgpu/terrain-indexed-hit.mjs';
import { createIndexedTerrainHitFixture, analyzeIndexedTerrainHits } from '../tools/indexed-terrain-hit-fixture.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('indexed terrain produces only local flat-normal and metric-distance candidates', () => {
  const source = createIndexedTerrainHitWGSL();
  assert.match(source, /@location\(0\) position: vec3f/);
  assert.match(source, /cross\(dpdx\(input.position\), dpdy\(input.position\)\)/);
  assert.match(source, /select\(screenNormal, -screenNormal, front\)/);
  assert.match(source, /dot\(normal, input.position\) \/ dot\(normal, ray\)/);
  assert.match(source, /cross\(rowX - ndc.x \* rowW, rowY - ndc.y \* rowW\)/);
  assert.doesNotMatch(source, /textureStore|intersectGlobal|uBodyCenter|6371000/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('indexed terrain candidate stages pass Naga', { skip: !validator || !existsSync(validator) }, () => {
  const result = spawnSync(validator, [], { input: createIndexedTerrainHitWGSL(),
    encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''));
});

test('retains the original single-winner normal rejection separately from edge-set geometry', async () => {
  const fixture = await createIndexedTerrainHitFixture();
  const load = name => gunzipSync(readFileSync(new URL(
    `../docs/evidence/indexed-terrain-hit-${name}-20261105.json.gz`, import.meta.url)));
  const plan = load('plan-plane'), report = load('report-plane');
  assert.equal(sha(plan), 'be5d7acb01f32b2dfc7370ce76a87afaa335f288045a83cd722e2c75e3475617');
  assert.equal(sha(report), '53cf5cd776050d40495ba8fccbb0adf6992a7874fcc9a97c466d0411635e1805');
  assert.equal(plan.toString(), JSON.stringify(fixture.plan));
  assert.throws(() => analyzeIndexedTerrainHits(JSON.parse(report), fixture), /Hit oracle failed/);
});

test('complete independent oracle words pass while poisoned, missing and inert controls fail', async () => {
  const fixture = await createIndexedTerrainHitFixture(), { plan } = fixture;
  const report = { schema: 1, width: plan.width, height: plan.height,
    adapter: { backend: 'Vulkan' }, shaderSha256: sha(plan.wgsl), errors: [],
    variants: plan.variants.map(v => {
      const output = new Float32Array(plan.width * plan.height * 4);
      for (let y = 0; y < plan.height; y++) for (let x = 0; x < plan.width; x++)
        output.set(fixture.oracle(v.meshes[0], x, y), (y * plan.width + x) * 4);
      return { id: v.id, words: Array.from(new Uint32Array(output.buffer)), sha256: sha(output) };
    }) };
  assert.equal(analyzeIndexedTerrainHits(report, fixture).raisedChangedDistances, 768);
  const rehash = v => { v.sha256 = sha(Uint32Array.from(v.words)); };
  const missing = structuredClone(report); missing.variants[0].words.pop();
  assert.throws(() => analyzeIndexedTerrainHits(missing, fixture), /Complete words/);
  const poison = structuredClone(report); poison.variants[0].words[0] = 0x7fc00000;
  rehash(poison.variants[0]);
  assert.throws(() => analyzeIndexedTerrainHits(poison, fixture), /invalid GPU hit/);
  const normals = structuredClone(report); normals.variants[0].words[1] = 0;
  rehash(normals.variants[0]);
  assert.throws(() => analyzeIndexedTerrainHits(normals, fixture), /Hit oracle failed/);
  const inert = structuredClone(report);
  inert.variants[2].words = [...inert.variants[0].words]; rehash(inert.variants[2]);
  assert.throws(() => analyzeIndexedTerrainHits(inert, fixture), /Hit oracle failed/);
});
