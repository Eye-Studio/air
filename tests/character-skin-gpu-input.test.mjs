import test from 'node:test';
import assert from 'node:assert/strict';
import { packSkinGpuBind, packSkinGpuPose } from '../engine/character/skin-gpu-input.mjs';

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const bind = (n = 2) => ({
  vertexCount: n,
  bindPositions: Float64Array.from({ length: n * 3 }, (_, i) => i + 0.25),
  bindNormals: Float32Array.from({ length: n * 3 }, (_, i) => i - 2),
  skinIndices: Uint16Array.from({ length: n * 4 }, (_, i) => i % 4),
  skinWeights: Float64Array.from({ length: n * 4 }, (_, i) => (i + 1) / 10),
});
const pose = () => ({ boneMatrices: [...identity(), ...identity()], bindMatrixInverse: identity(), matrixWorld: identity(), vertexCount: 2 });
const dv = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

test('every static ABI word, record stride and normal padding', () => {
  const input = bind();
  const packed = packSkinGpuBind(input, { boneCount: 4 });
  assert.ok(packed instanceof Uint8Array);
  assert.equal(packed.length, 128);
  const view = dv(packed);
  for (let i = 0; i < 2; i++) {
    const base = i * 64;
    for (let j = 0; j < 3; j++) {
      assert.equal(view.getFloat32(base + j * 4, true), Math.fround(input.bindPositions[i * 3 + j]));
      assert.equal(view.getFloat32(base + 16 + j * 4, true), input.bindNormals[i * 3 + j]);
    }
    assert.equal(view.getUint32(base + 12, true), 15);
    assert.equal(view.getUint32(base + 28, true), 0);
    for (let j = 0; j < 4; j++) {
      assert.equal(view.getUint32(base + 32 + j * 4, true), input.skinIndices[i * 4 + j]);
      assert.equal(view.getFloat32(base + 48 + j * 4, true), Math.fround(input.skinWeights[i * 4 + j]));
    }
  }
});

test('double threshold mask distinguishes F32(1e-4), exact boundary and zero', () => {
  const input = bind(1);
  input.skinWeights = [Math.fround(1e-4), 1e-4, 0, 1e-4 + Number.EPSILON];
  assert.equal(dv(packSkinGpuBind(input, { boneCount: 4 })).getUint32(12, true), 10);
  assert.equal(dv(packSkinGpuBind(input, { boneCount: 4, weightThreshold: Math.fround(1e-4) })).getUint32(12, true), 11);
  input.skinWeights = [0, 0, 0, 0];
  assert.equal(dv(packSkinGpuBind(input, { boneCount: 4 })).getUint32(12, true), 0);
  assert.equal(dv(packSkinGpuBind(input, { boneCount: 4, weightThreshold: 0 })).getUint32(12, true), 15);
  input.skinWeights = [-2, -1, 0, 1];
  assert.equal(dv(packSkinGpuBind(input, { boneCount: 4, weightThreshold: -1 })).getUint32(12, true), 14);
});

test('inactive out-of-palette indices canonicalize; malformed indices still reject', () => {
  const input = bind(1);
  input.skinWeights = [0, 0, 0, 1];
  input.skinIndices = [-99, Number.MAX_SAFE_INTEGER, 65536, 0];
  const view = dv(packSkinGpuBind(input, { boneCount: 1 }));
  for (let j = 0; j < 4; j++) assert.equal(view.getUint32(32 + j * 4, true), 0);
  for (const index of [NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    input.skinIndices[0] = index;
    assert.throws(() => packSkinGpuBind(input, { boneCount: 1 }));
  }
  input.skinIndices[0] = 0;
  for (const index of [-1, 1]) {
    input.skinIndices[3] = index;
    assert.throws(() => packSkinGpuBind(input, { boneCount: 1 }), /palette/);
  }
});

test('pose ABI all matrix offsets, counts, reserved words and f32 rounding', () => {
  const input = pose();
  for (const [k, matrix] of [input.bindMatrixInverse, input.matrixWorld].entries()) {
    for (let i = 0; i < 16; i++) if (i % 4 !== 3) matrix[i] = (k + 1) * 20 + i + 1 / 3;
  }
  input.boneMatrices[12] = 1 / 3;
  const { bones, uniform } = packSkinGpuPose(input);
  assert.ok(bones instanceof Float32Array);
  assert.equal(bones.length, 32);
  assert.equal(uniform.length, 144);
  assert.deepEqual([...bones], input.boneMatrices.map(Math.fround));
  const view = dv(uniform);
  for (let i = 0; i < 16; i++) {
    assert.equal(view.getFloat32(i * 4, true), Math.fround(input.bindMatrixInverse[i]));
    assert.equal(view.getFloat32(64 + i * 4, true), Math.fround(input.matrixWorld[i]));
  }
  assert.equal(view.getUint32(128, true), 2);
  assert.equal(view.getUint32(132, true), 2);
  assert.equal(view.getUint32(136, true), 0);
  assert.equal(view.getUint32(140, true), 0);
});

test('dimensions and bounded counts reject before allocating', () => {
  for (const n of [0, -1, 1.5, NaN, Infinity, 1_048_577]) {
    assert.throws(() => packSkinGpuBind({ ...bind(), vertexCount: n }, { boneCount: 4 }));
    assert.throws(() => packSkinGpuPose({ ...pose(), vertexCount: n }));
  }
  for (const n of [undefined, 0, -1, 1.5, 65_537]) assert.throws(() => packSkinGpuBind(bind(), { boneCount: n }));
  for (const key of ['bindPositions', 'bindNormals', 'skinIndices', 'skinWeights']) {
    for (const bad of [null, [], new DataView(new ArrayBuffer(32)), new Float32Array(100)]) {
      assert.throws(() => packSkinGpuBind({ ...bind(), [key]: bad }, { boneCount: 4 }));
    }
  }
  for (const key of ['boneMatrices', 'bindMatrixInverse', 'matrixWorld']) {
    for (const bad of [null, [], new Float32Array(15), new Float32Array(17)]) assert.throws(() => packSkinGpuPose({ ...pose(), [key]: bad }));
  }
  assert.throws(() => packSkinGpuPose({ ...pose(), boneMatrices: { length: 65_537 * 16 } }));
});

test('nonfinite inputs, f32 overflow and malformed thresholds reject', () => {
  for (const key of ['bindPositions', 'bindNormals', 'skinWeights']) {
    for (const bad of [NaN, Infinity, -Infinity, 1e39, '1', 1n]) {
      const input = bind();
      input[key] = [...input[key]];
      input[key][0] = bad;
      assert.throws(() => packSkinGpuBind(input, { boneCount: 4 }));
    }
  }
  for (const threshold of [NaN, Infinity, -Infinity, '0', null]) assert.throws(() => packSkinGpuBind(bind(), { boneCount: 4, weightThreshold: threshold }));
  for (const key of ['boneMatrices', 'bindMatrixInverse', 'matrixWorld']) {
    for (const bad of [NaN, Infinity, -Infinity, 1e39, '1', 1n]) {
      const input = pose();
      input[key][0] = bad;
      assert.throws(() => packSkinGpuPose(input));
    }
  }
});

test('affine checks inspect original doubles and every bone', () => {
  for (const key of ['boneMatrices', 'bindMatrixInverse', 'matrixWorld']) {
    for (const index of [3, 7, 11, 15]) {
      const input = pose();
      input[key][index] += index === 15 ? Number.EPSILON : Number.MIN_VALUE;
      assert.throws(() => packSkinGpuPose(input), /affine/);
    }
  }
  const input = pose();
  input.boneMatrices[31] = 2;
  assert.throws(() => packSkinGpuPose(input), /affine/);
});

function offsetCopy(values) {
  const storage = new Float64Array(values.length + 4);
  storage.fill(NaN);
  storage.set(values, 2);
  return storage.subarray(2, values.length + 2);
}

test('subarrays honor offsets; outputs own separate buffers and survive input mutation', () => {
  const input = bind();
  for (const key of ['bindPositions', 'bindNormals', 'skinIndices', 'skinWeights']) input[key] = offsetCopy(input[key]);
  const packed = packSkinGpuBind(input, { boneCount: 4 });
  assert.deepEqual(packed, packSkinGpuBind(bind(), { boneCount: 4 }));
  const before = packed.slice();
  for (const key of ['bindPositions', 'bindNormals', 'skinIndices', 'skinWeights']) {
    assert.notEqual(packed.buffer, input[key].buffer);
    input[key].fill(0);
  }
  assert.deepEqual(packed, before);
  const p = pose();
  for (const key of ['boneMatrices', 'bindMatrixInverse', 'matrixWorld']) p[key] = offsetCopy(p[key]);
  const result = packSkinGpuPose(p);
  const snapshot = { bones: result.bones.slice(), uniform: result.uniform.slice() };
  assert.notEqual(result.bones.buffer, result.uniform.buffer);
  for (const key of ['boneMatrices', 'bindMatrixInverse', 'matrixWorld']) {
    assert.notEqual(result.bones.buffer, p[key].buffer);
    assert.notEqual(result.uniform.buffer, p[key].buffer);
    p[key].fill(0);
  }
  assert.deepEqual(result, snapshot);
  assert.notEqual(packSkinGpuBind(bind(), { boneCount: 4 }).buffer, packed.buffer);
});

test('all shared input buffers reject, including subarrays', () => {
  for (const key of ['bindPositions', 'bindNormals', 'skinIndices', 'skinWeights']) {
    const input = bind();
    const shared = new Float64Array(new SharedArrayBuffer((input[key].length + 2) * 8));
    input[key] = shared.subarray(1, shared.length - 1);
    assert.throws(() => packSkinGpuBind(input, { boneCount: 4 }), /shared/);
  }
  for (const key of ['boneMatrices', 'bindMatrixInverse', 'matrixWorld']) {
    const input = pose();
    const shared = new Float64Array(new SharedArrayBuffer(input[key].length * 8));
    shared.set(input[key]);
    input[key] = shared;
    assert.throws(() => packSkinGpuPose(input), /shared/);
  }
});

test('inclusive count limits, highest palette index and input immutability', () => {
  const input = bind(1);
  input.skinIndices = [65535, 0, 0, 0];
  input.skinWeights = [1, 0, 0, 0];
  const snapshot = structuredClone(input);
  const bytes = packSkinGpuBind(input, { boneCount: 65536 });
  assert.equal(dv(bytes).getUint32(32, true), 65535);
  assert.deepEqual(input, snapshot);
  bytes.fill(255);
  assert.deepEqual(input, snapshot);
  const matrices = new Float32Array(65536 * 16);
  for (let i = 0; i < 65536; i++) matrices.set(identity(), i * 16);
  const p = { ...pose(), boneMatrices: matrices, vertexCount: 1048576 };
  const previous = matrices.slice();
  const result = packSkinGpuPose(p);
  assert.equal(dv(result.uniform).getUint32(128, true), 1048576);
  assert.equal(dv(result.uniform).getUint32(132, true), 65536);
  assert.deepEqual(matrices, previous);
  result.bones.fill(0);
  result.uniform.fill(255);
  assert.deepEqual(matrices, previous);
  assert.deepEqual(p.bindMatrixInverse, identity());
  assert.deepEqual(p.matrixWorld, identity());
});
