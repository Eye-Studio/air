import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';

test('GPU refit rejects unsafe pose addresses and excessive dispatch depth', () => {
  const singleton = createCharacterShadowBvh(new Float32Array(3), new Uint32Array(3));
  for (const count of [2 ** 53, Math.floor(0xffffffff / 5) + 1]) {
    assert.throws(() => createCharacterShadowGpuPlan(singleton, new Uint32Array(3), count), /integer|u32/);
  }
  const triCount = 40, nodeCount = triCount * 2 - 1;
  const data = new Float32Array(nodeCount * 8 + triCount * 16);
  for (let i = 0; i < triCount - 1; i++) {
    data[i * 8 + 3] = nodeCount - i;
    data[i * 8 + 7] = -1;
  }
  data[(triCount - 1) * 8 + 3] = triCount;
  for (let i = triCount; i < nodeCount; i++) {
    data[i * 8 + 3] = i + 1;
    data[i * 8 + 7] = i - triCount + 1;
  }
  assert.throws(() => createCharacterShadowGpuPlan(
    { data, triCount, nodeCount, triangleOffset: nodeCount * 8 },
    new Uint32Array(triCount * 3), 1), /depth exceeds 32/);
});

test('GPU refit schedule descriptors cannot be mutated after validation', () => {
  const packet = createCharacterShadowBvh(new Float32Array(6), new Uint32Array([0,0,0,1,1,1]));
  const plan = createCharacterShadowGpuPlan(packet, new Uint32Array([0,0,0,1,1,1]), 2);
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.levels));
  assert.ok(Object.isFrozen(plan.levels[0]));
  assert.throws(() => { plan.levels[0].count = 0; }, TypeError);
});
