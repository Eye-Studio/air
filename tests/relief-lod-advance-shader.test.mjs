import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefLodAdvanceWGSL } from '../shaders/webgpu/relief-lod-advance.mjs';

test('advance helper is binding-free with isolated symbols and explicit non-hit statuses', () => {
  const source = createReliefLodAdvanceWGSL('terrainStep');
  assert.ok(!source.includes('@binding') && !source.includes('@group'));
  assert.ok(!source.includes('reliefLod'));
  assert.ok(source.includes('fn terrainStepAdvance('));
  assert.ok(source.includes('bitcast<u32>(v)'));
  assert.ok(source.includes('0.99999237060546875'));
  assert.ok(source.includes('lipschitz * speed'));
  assert.ok(source.includes('min(maximum, domain)'));
  assert.ok(source.includes('1.1754943508222875e-38'));
  assert.ok(source.includes('NEVER hit/miss'));
});

test('advance helper identifiers cannot inject WGSL', () => {
  for (const prefix of ['', '0name', 'x;bad', 'x.y', '_reserved', null, {}]) {
    assert.throws(() => createReliefLodAdvanceWGSL(prefix), /identifier/);
  }
});
