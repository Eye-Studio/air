import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan, validateCharacterShadowGpuDispatch } from '../engine/character/shadow-gpu-plan.mjs';

function fixture() {
  const indices = new Uint32Array([0, 1, 2]);
  const packet = createCharacterShadowBvh(new Float32Array([0,0,0,1,0,0,0,1,0]), indices);
  const plan = createCharacterShadowGpuPlan(packet, indices, 3);
  const model = new Float32Array(16);
  model[0] = model[5] = model[10] = model[15] = 1;
  return { packet, indices, plan, args: { pose: new Float32Array(15), model, outputBaseFloats: 64, outputFloatCapacity: 88 } };
}

test('exposed metadata and topology cannot mutate private validated snapshots', () => {
  const { packet, plan } = fixture();
  plan.metadata.fill(123);
  plan.topology.fill(123);
  packet.data[3] = 123;
  assert.deepEqual([...plan.metadata], [0,1,2,0]);
  assert.equal(plan.topology[3], 1);
  assert.equal(plan.topology[7], 0);
});

test('GPU plan rejects substituted mesh indices and mismatched vertex count', () => {
  const { packet, indices } = fixture();
  assert.throws(() => createCharacterShadowGpuPlan(packet, new Uint32Array([2,1,0]), 3), /owned mesh/);
  assert.throws(() => createCharacterShadowGpuPlan(packet, indices, 400), /owned mesh vertex count/);
});

test('dispatch admission rejects overflow, wrong capacity and all non-finite model/pose values', () => {
  const { plan, args } = fixture();
  assert.equal(validateCharacterShadowGpuDispatch(plan, args), true);
  assert.throws(() => validateCharacterShadowGpuDispatch({ ...plan }, args), /owned GPU plan/);
  assert.throws(() => validateCharacterShadowGpuDispatch(plan, { ...args, outputBaseFloats: 0xfffffff8 }), /u32/);
  assert.throws(() => validateCharacterShadowGpuDispatch(plan, { ...args, outputFloatCapacity: 87 }), /capacity/);
  for (let slot = 0; slot < 16; slot++) {
    const model = new Float32Array(args.model);
    model[slot] = Infinity;
    assert.throws(() => validateCharacterShadowGpuDispatch(plan, { ...args, model }), /non-finite/);
  }
  const pose = new Float32Array(args.pose);
  pose[14] = NaN;
  assert.throws(() => validateCharacterShadowGpuDispatch(plan, { ...args, pose }), /non-finite/);
});
