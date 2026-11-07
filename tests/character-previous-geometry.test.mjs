import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterPreviousGeometry, CHARACTER_PREVIOUS_GEOMETRY_ABI as abi } from '../engine/character/previous-geometry.mjs';

const indices = () => new Uint32Array([0, 1, 2, 2, 1, 3]);
const packet = () => createCharacterPreviousGeometry({ indices: indices(), vertexCount: 4 });
const positions = () => new Float32Array([0, -0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

test('shared ABI and real packet offsets/extent/upload prefix are exact', () => {
  assert.ok(Object.isFrozen(abi)); assert.deepEqual(abi, { magic: 0x41504d31, version: 1, headerWords: 16,
    maxVertices: 131072, maxTriangles: 131072, maxBytes: 4 * 1024 ** 2 });
  const p = packet(); assert.ok(Object.isFrozen(p)); assert.ok(p.data instanceof Uint32Array);
  assert.equal(p.data.byteLength, (16 + 12 + 6) * 4); assert.equal(p.uploadBytes, 64 + 4 * 12);
  assert.equal(p.vertexCount, 4); assert.equal(p.triangleCount, 2);
  assert.deepEqual([...p.data.slice(0, 9)], [abi.magic, 1, 4, 2, 16, 28, 34, 0, p.topologyId]);
  assert.deepEqual([...p.data.slice(9, 16)], new Array(7).fill(0));
  assert.deepEqual(p.data.slice(28), indices());
});

test('topology hash is unsigned word-wise FNV with vertex count first, independent of index storage width', () => {
  const reference = words => {
    let value = 2166136261n;
    for (const word of words) value = ((value ^ BigInt(word)) * 16777619n) & 0xffffffffn;
    return Number(value);
  };
  const a = packet(), b = createCharacterPreviousGeometry({ indices: new Uint16Array(indices()), vertexCount: 4 });
  assert.equal(a.topologyId, reference([4, ...indices()])); assert.equal(a.topologyId, b.topologyId);
  const c = createCharacterPreviousGeometry({ indices: indices(), vertexCount: 5 });
  assert.notEqual(a.topologyId, c.topologyId);
  const d = createCharacterPreviousGeometry({ indices: new Uint32Array([0, 2, 1, 2, 1, 3]), vertexCount: 4 });
  assert.notEqual(a.topologyId, d.topologyId);
});

test('caller topology/position mutation cannot change copied data; signed zero and F32 words survive', () => {
  const input = indices(), p = createCharacterPreviousGeometry({ indices: input, vertexCount: 4 }); input.fill(0);
  const pose = positions(); p.update({ positions: pose, poseGeneration: 0xfffffffe });
  assert.deepEqual(p.data.slice(28), indices());
  assert.deepEqual(p.data.slice(16, 28), new Uint32Array(pose.buffer));
  assert.equal(p.data[17], 0x80000000); assert.equal(p.data[7], 0xfffffffe);
  pose.fill(99); assert.equal(new Float32Array(p.data.buffer)[18], 2);
  const second = packet(); assert.notEqual(p.data.buffer, second.data.buffer);
  p.data[9] = 12; p.data[0] = 0;
  p.update({ positions: positions(), poseGeneration: 0 });
  assert.equal(p.data[0], abi.magic); assert.equal(p.data[9], 0); assert.equal(p.data[7], 0);
});

test('overlapping packet aliases are copied before complete header publication', () => {
  const p = packet(); p.update({ positions: positions(), poseGeneration: 3 });
  const overlapping = new Float32Array(p.data.buffer, 15 * 4, 12), expected = new Uint32Array(12);
  expected.set(new Uint32Array(overlapping.buffer, overlapping.byteOffset, overlapping.length));
  p.update({ positions: overlapping, poseGeneration: 4 });
  assert.deepEqual(p.data.slice(16, 28), expected); assert.equal(p.data[7], 4);
  assert.deepEqual([...p.data.slice(9, 16)], new Array(7).fill(0)); assert.deepEqual(p.data.slice(28), indices());
  const own = new Float32Array(p.data.buffer, 64, 12), same = p.data.slice(16, 28);
  p.update({ positions: own, poseGeneration: 5 }); assert.deepEqual(p.data.slice(16, 28), same);
});

test('failed updates validate all values before changing any packet word', () => {
  const p = packet(); p.update({ positions: positions(), poseGeneration: 6 }); const before = p.data.slice();
  for (const bad of [NaN, Infinity, -Infinity]) {
    const pose = positions(); pose[11] = bad;
    assert.throws(() => p.update({ positions: pose, poseGeneration: 7 })); assert.deepEqual(p.data, before);
  }
  for (const poseGeneration of [undefined, -1, .5, 0xffffffff, 2 ** 32, Infinity, '7']) {
    assert.throws(() => p.update({ positions: positions(), poseGeneration })); assert.deepEqual(p.data, before);
  }
  for (const pose of [new Float32Array(11), new Float64Array(12), new Array(12).fill(0),
    new Float32Array(new SharedArrayBuffer(48))]) {
    assert.throws(() => p.update({ positions: pose, poseGeneration: 7 })); assert.deepEqual(p.data, before);
  }
});

test('dense typed topology, index bounds and hard maximums reject malformed construction', () => {
  for (const vertexCount of [0, -1, .5, 131073, NaN, Infinity, '4'])
    assert.throws(() => createCharacterPreviousGeometry({ indices: indices(), vertexCount }));
  for (const topology of [[], [0, , 2], new Uint32Array(), new Uint32Array([0, 1]), new Int32Array([0, 1, 2]),
    new Uint32Array([0, 1, 4]), new Uint32Array(new SharedArrayBuffer(12)), new Uint32Array(131073 * 3)])
    assert.throws(() => createCharacterPreviousGeometry({ indices: topology, vertexCount: 4 }));
  const largest = createCharacterPreviousGeometry({ vertexCount: abi.maxVertices, indices: new Uint32Array(abi.maxTriangles * 3) });
  assert.equal(largest.triangleCount, abi.maxTriangles); assert.ok(largest.data.byteLength <= abi.maxBytes);
  assert.equal(largest.uploadBytes, 64 + abi.maxVertices * 12);
});
