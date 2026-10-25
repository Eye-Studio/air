import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import {
  createCharacterShadowGpuPlan,
  validateCharacterShadowGpuDispatch,
  validateCharacterShadowGpuRefitDispatch,
} from '../engine/character/shadow-gpu-plan.mjs';
import { validateCharacterShadowGpuFiniteTransform } from '../engine/character/shadow-gpu-input.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function fixture(vertexCount = 3) {
  const indices = new Uint32Array([0, 1, 2]);
  const packet = createCharacterShadowBvh(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices);
  const plan = createCharacterShadowGpuPlan(packet, indices, vertexCount);
  const model = identity();
  const pose = new Float32Array(vertexCount * 5);
  pose[0] = 0.1; pose[1] = 1.76; pose[2] = -0.4;
  pose[3] = -1e30; pose[4] = 1e30;
  const packetFloats = plan.triangleOffset + plan.triCount * 16;
  return {
    plan,
    input: {
      pose,
      model,
      outputBaseFloats: 64,
      outputFloatCapacity: 64 + packetFloats,
    },
  };
}

function oldComposition(plan, input) {
  validateCharacterShadowGpuDispatch(plan, input);
  validateCharacterShadowGpuFiniteTransform(input.pose, input.model, plan.vertexCount);
  return true;
}

function acceptance(run) {
  try {
    run();
    return 'accept';
  } catch {
    return 'reject';
  }
}

function assertSameAcceptance(plan, input) {
  assert.equal(
    acceptance(() => validateCharacterShadowGpuRefitDispatch(plan, input)),
    acceptance(() => oldComposition(plan, input)),
  );
}

function snapshot(plan, input) {
  return {
    pose: Float32Array.from(input.pose),
    model: Float32Array.from(input.model),
    metadata: Uint32Array.from(plan.metadata),
    topology: Float32Array.from(plan.topology),
    nodeCount: plan.nodeCount,
    triCount: plan.triCount,
    vertexCount: plan.vertexCount,
    triangleOffset: plan.triangleOffset,
    levels: plan.levels.map((l) => ({ offset: l.offset, count: l.count })),
    outputBaseFloats: input.outputBaseFloats,
    outputFloatCapacity: input.outputFloatCapacity,
  };
}

function assertUnmutated(plan, input, before) {
  assert.deepEqual([...input.pose], [...before.pose]);
  assert.deepEqual([...input.model], [...before.model]);
  assert.deepEqual([...plan.metadata], [...before.metadata]);
  assert.deepEqual([...plan.topology], [...before.topology]);
  assert.equal(plan.nodeCount, before.nodeCount);
  assert.equal(plan.triCount, before.triCount);
  assert.equal(plan.vertexCount, before.vertexCount);
  assert.equal(plan.triangleOffset, before.triangleOffset);
  assert.deepEqual(plan.levels.map((l) => ({ offset: l.offset, count: l.count })), before.levels);
  assert.equal(input.outputBaseFloats, before.outputBaseFloats);
  assert.equal(input.outputFloatCapacity, before.outputFloatCapacity);
}

function assertRejectsUnmutated(plan, input, run) {
  const before = snapshot(plan, input);
  assert.throws(run);
  assertUnmutated(plan, input, before);
}

test('refit dispatch matches old composition on valid affine pose/model', () => {
  const { plan, input } = fixture();
  assert.equal(oldComposition(plan, input), true);
  assert.equal(validateCharacterShadowGpuRefitDispatch(plan, input), true);
  assertSameAcceptance(plan, input);
  const before = snapshot(plan, input);
  validateCharacterShadowGpuRefitDispatch(plan, input);
  assertUnmutated(plan, input, before);
});

test('refit and old composition agree on mutated finite pose and UV tiles', () => {
  const { plan, input } = fixture();
  input.pose[0] = 12.5;
  input.pose[1] = -0.25;
  input.pose[2] = 3;
  input.pose[9] = 2.5;
  input.pose[10] = -4;
  input.model[12] = 512;
  input.model[13] = 3;
  input.model[14] = -256;
  assertSameAcceptance(plan, input);
  assert.equal(validateCharacterShadowGpuRefitDispatch(plan, input), true);
});

test('NaN/infinity positions, UVs and model reject equally without mutation', () => {
  const { plan, input } = fixture();
  for (let slot = 0; slot < 3; slot++) {
    const pose = new Float32Array(input.pose);
    pose[slot] = NaN;
    const args = { ...input, pose };
    assertSameAcceptance(plan, args);
    assertRejectsUnmutated(plan, args, () => validateCharacterShadowGpuRefitDispatch(plan, args));
  }
  for (let slot = 3 * plan.vertexCount; slot < input.pose.length; slot++) {
    const pose = new Float32Array(input.pose);
    pose[slot] = Infinity;
    const args = { ...input, pose };
    assertSameAcceptance(plan, args);
    assertRejectsUnmutated(plan, args, () => validateCharacterShadowGpuRefitDispatch(plan, args));
  }
  for (let slot = 0; slot < 16; slot++) {
    const model = new Float32Array(input.model);
    model[slot] = Infinity;
    const args = { ...input, model };
    assertSameAcceptance(plan, args);
    assertRejectsUnmutated(plan, args, () => validateCharacterShadowGpuRefitDispatch(plan, args));
  }
});

test('affine failure and finite arithmetic overflow budget reject equally', () => {
  const { plan, input } = fixture();
  for (const slot of [3, 7, 11, 15]) {
    const model = identity();
    model[slot] = slot === 15 ? 0 : 1;
    const args = { ...input, model };
    assertSameAcceptance(plan, args);
    assertRejectsUnmutated(plan, args, () => validateCharacterShadowGpuRefitDispatch(plan, args));
  }

  const pose = new Float32Array(input.pose);
  pose[0] = 1e30; pose[1] = 1e30; pose[2] = 0;
  const model = identity(); model[0] = 1e30; model[4] = -1e30;
  const overflow = { ...input, pose, model };
  // Bare dispatch admits finite values; composed/refit preflight must reject budget overflow.
  assert.equal(validateCharacterShadowGpuDispatch(plan, overflow), true);
  assert.throws(() => oldComposition(plan, overflow), /finite arithmetic budget/);
  assertSameAcceptance(plan, overflow);
  assertRejectsUnmutated(plan, overflow, () => validateCharacterShadowGpuRefitDispatch(plan, overflow));
});

test('foreign plan, bad shapes, capacity/base/u32 addressing reject without mutation', () => {
  const { plan, input } = fixture();
  const foreign = { ...plan };
  assertSameAcceptance(foreign, input);
  assert.throws(() => validateCharacterShadowGpuRefitDispatch(foreign, input), /owned GPU plan/);

  const shortPose = { ...input, pose: new Float32Array(4) };
  assertSameAcceptance(plan, shortPose);
  assertRejectsUnmutated(plan, shortPose, () => validateCharacterShadowGpuRefitDispatch(plan, shortPose));

  const badModel = { ...input, model: new Float32Array(15) };
  assertSameAcceptance(plan, badModel);
  assertRejectsUnmutated(plan, badModel, () => validateCharacterShadowGpuRefitDispatch(plan, badModel));

  const u32 = { ...input, outputBaseFloats: 0xfffffff8 };
  assertSameAcceptance(plan, u32);
  assertRejectsUnmutated(plan, u32, () => validateCharacterShadowGpuRefitDispatch(plan, u32));

  const capacity = { ...input, outputFloatCapacity: input.outputFloatCapacity - 1 };
  assertSameAcceptance(plan, capacity);
  assertRejectsUnmutated(plan, capacity, () => validateCharacterShadowGpuRefitDispatch(plan, capacity));

  const negativeBase = { ...input, outputBaseFloats: -1 };
  assertSameAcceptance(plan, negativeBase);
  assertRejectsUnmutated(plan, negativeBase, () => validateCharacterShadowGpuRefitDispatch(plan, negativeBase));
});

test('RHI runs the complete fused preflight before resources and does not repeat old scans', () => {
  const source = readFileSync(new URL('../rhi/character-shadow-refit-pass.mjs', import.meta.url), 'utf8');
  assert.match(source, /validateCharacterShadowGpuRefitDispatch\(plan, \{/);
  assert.doesNotMatch(source, /validateCharacterShadowGpuDispatch\(|validateCharacterShadowGpuFiniteTransform\(/);
  const encode = source.slice(source.indexOf('  function encode('));
  assert.ok(encode.indexOf('validateCharacterShadowGpuRefitDispatch') >= 0);
  assert.ok(encode.indexOf('validateCharacterShadowGpuRefitDispatch') < encode.indexOf('resourcesFor(plan,'));
});
