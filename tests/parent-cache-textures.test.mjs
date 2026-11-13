import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { createParentCacheTextures } from '../tools/helpers/parent-cache-textures.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const field = evidence.blob(evidence.archive.cases.attribution.files['probe/global-relief.bin']);
function device(limit = 8192) {
  return { limits: { maxTextureDimension2D: limit },
    createTexture() { assert.fail('Admission must fail before GPU allocation'); } };
}

test('combined CPU/GPU budgets and device dimensions reject before creating textures', () => {
  const own = () => assert.fail('No resource must escape failed admission');
  assert.throws(() => createParentCacheTextures(device(), field, { own, maxCpuBytes: 0 }), /budget/);
  assert.throws(() => createParentCacheTextures(device(), field, { own, maxGpuBytes: 0 }), /budget/);
  assert.throws(() => createParentCacheTextures(device(2048), field, { own }), /dimensions/);
});

test('changed content with matching dimensions cannot reuse a cache identity', () => {
  const changed = Buffer.from(field); changed[1000] ^= 1;
  assert.throws(() => createParentCacheTextures(device(), changed, { own() {} }));
  assert.throws(() => createParentCacheTextures(device(), field, { own() {}, maxCpuBytes: Infinity }));
  assert.throws(() => createParentCacheTextures(device(), field, {}));
});
