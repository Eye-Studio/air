import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineReliefLodSamplingWGSL } from '../shaders/webgpu/fine-relief-lod-sampling.mjs';

test('fine geographic sampling is binding-free and parameterized without source replacement', () => {
  const source = createFineReliefLodSamplingWGSL({ storageName: 'terrainWords', prefix: 'renderLod' });
  assert.ok(!source.includes('@binding'));
  assert.ok(source.includes('fn renderLodSample('));
  assert.ok(source.includes('arrayLength(&terrainWords)'));
  assert.ok(!source.includes('globalRelief'));
  assert.ok(source.includes('NORMALIZED longitude [-180,180]'));
  assert.ok(source.includes('0x7f800000u'));
  assert.ok(source.includes('if (terrainWords[d + 4u] != 0.0)'));
});

test('shader identifiers cannot inject source', () => {
  for (const value of ['', 'x;bad', '0name', {}, null, '_reserved']) {
    assert.throws(() => createFineReliefLodSamplingWGSL({ storageName: value }), /identifier/);
    assert.throws(() => createFineReliefLodSamplingWGSL({ prefix: value }), /identifier/);
  }
});
