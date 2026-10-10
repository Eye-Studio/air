import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCharacterShadowBvh as candidate, getCharacterShadowTopologySnapshot } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowBvh as original } from '../tools/fixtures/character-shadow-bvh-d4c8d8a.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const bytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

for (const Type of [Uint16Array, Uint32Array]) {
  test(`offset ${Type.name} inputs retain owned indices and detached GPU topology`, () => {
    const positions = new Float32Array([0, -0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const uvs = new Float32Array([-0, 0, 1, 0, 0, 1, 1, 1]);
    const storage = new Type([65535, 0, 1, 2, 0, 2, 3, 65535]);
    const indices = storage.subarray(1, 7);
    const actual = candidate(positions, indices);
    const reference = original(positions, indices);
    actual.refit(positions, uvs, identity()); reference.refit(positions, uvs, identity());
    const first = getCharacterShadowTopologySnapshot(actual);
    const expectedIndices = new Uint32Array(first.indices);
    const expectedNodes = new Float32Array(first.nodes);
    first.indices.fill(3); first.nodes.fill(NaN); storage.fill(65535);
    positions[11] += 0.25; uvs[0] = -0.125;
    actual.refit(positions, uvs, identity()); reference.refit(positions, uvs, identity());
    assert.deepEqual(bytes(actual.data), bytes(reference.data));
    const second = getCharacterShadowTopologySnapshot(actual);
    assert.deepEqual(second.indices, expectedIndices);
    assert.deepEqual(second.nodes, expectedNodes);
    const accepted = Buffer.from(bytes(actual.data));
    const enlarged = new Float32Array(positions.length + 3); enlarged.set(positions);
    assert.throws(() => actual.refit(enlarged, uvs, identity()), /topology vertex count changed/);
    assert.deepEqual(bytes(actual.data), accepted);
  });
}

test('nonfinite unreferenced vertex and UV reject without packet publication', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 2, 2]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 2, 2]);
  const actual = candidate(positions, new Uint16Array([0, 1, 2]));
  actual.refit(positions, uvs, identity());
  const accepted = Buffer.from(bytes(actual.data));
  for (const array of [positions, uvs]) {
    const value = array.at(-1); array[array.length - 1] = NaN;
    assert.throws(() => actual.refit(positions, uvs, identity()), /non-finite/);
    assert.deepEqual(bytes(actual.data), accepted);
    array[array.length - 1] = value;
    actual.refit(positions, uvs, identity());
    assert.deepEqual(bytes(actual.data), accepted);
  }
});
function mesh(triangles) {
  const positions = new Float32Array((triangles + 2) * 3);
  const uvs = new Float32Array((triangles + 2) * 2);
  const indices = new Uint32Array(triangles * 3);
  let seed = 87;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5);
  positions.set([0, -0, 0, 0, 0, -0]);
  for (let i = 6; i < positions.length; i++) positions[i] = random() * 3;
  for (let i = 0; i < uvs.length; i++) uvs[i] = random() * 4;
  uvs[0] = -0;
  for (let t = 0; t < triangles; t++) indices.set([t, t + 1, t + 2], t * 3);
  return { positions, uvs, indices };
}

test('frozen CPU refit oracle is hash-pinned, independent of Git history', () => {
  const source = readFileSync(new URL('../tools/fixtures/character-shadow-bvh-d4c8d8a.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(createHash('sha256').update(source).digest('hex'), '921579c2cbb55fc375b9904f85a9e6b10602fb5f7bace832e91edb1ef8c7e280');
});

for (const count of [1, 2, 3, 17, 129, 257, 4097]) {
  test(`full CPU BVH packet is byte-identical for ${count} shared-vertex triangles`, () => {
    const { positions, uvs, indices } = mesh(count);
    const reference = original(positions, indices);
    const actual = candidate(positions, indices);
    assert.equal(actual.nodeCount, reference.nodeCount);
    assert.equal(actual.triangleOffset, reference.triangleOffset);
    const model = identity();
    for (let frame = 0; frame < 8; frame++) {
      if (frame === 1) { model[0] = 0.8; model[2] = 0.6; model[8] = -0.6; model[10] = 0.8; model[12] = 512.25; }
      if (frame === 2) model[5] = -1.5;
      if (frame === 3) { model[0] = 0; model[8] = 0; model[12] = 0; }
      if (frame === 4) model.set(identity());
      if (frame >= 5) {
        positions[positions.length - 2] += 0.03125;
        uvs[0] = frame === 6 ? -0 : frame * -0.25;
        indices.fill(0); // Topology must remain the owned snapshot.
      }
      reference.refit(positions, uvs, model);
      assert.equal(actual.refit(positions, uvs, model), actual);
      assert.deepEqual(bytes(actual.data), bytes(reference.data));
    }
  });
}

test('rejected refits preserve the published packet and recover exactly', () => {
  const { positions, uvs, indices } = mesh(17);
  const actual = candidate(positions, indices);
  const reference = original(positions, indices);
  actual.refit(positions, uvs, identity());
  reference.refit(positions, uvs, identity());
  const accepted = Buffer.from(bytes(actual.data));
  const badPosition = positions.slice(); badPosition[0] = NaN;
  const badUv = uvs.slice(); badUv[badUv.length - 1] = Infinity;
  const hugePosition = positions.slice(); hugePosition[0] = 1e30;
  const hugeModel = identity(); hugeModel[0] = 1e30;
  const badModel = identity(); badModel[12] = NaN;
  for (const args of [[badPosition, uvs, identity()], [positions, badUv, identity()],
    [hugePosition, uvs, hugeModel], [positions, uvs, badModel], [positions.slice(3), uvs, identity()]]) {
    assert.throws(() => actual.refit(...args), RangeError);
    assert.throws(() => reference.refit(...args), RangeError);
    assert.deepEqual(bytes(actual.data), accepted);
  }
  positions[7] += 0.125; uvs[0] = -0.75;
  actual.refit(positions, uvs, identity()); reference.refit(positions, uvs, identity());
  assert.deepEqual(bytes(actual.data), bytes(reference.data));
});

test('refit retains exposed metadata and triangle padding, restores all bounds', () => {
  const { positions, uvs, indices } = mesh(17);
  const actual = candidate(positions, indices), reference = original(positions, indices);
  for (const packet of [actual, reference]) {
    packet.data.fill(-7.25);
    packet.refit(positions, uvs, identity());
  }
  assert.deepEqual(bytes(actual.data), bytes(reference.data));
  assert.equal(actual.data[3], -7.25);
  assert.equal(actual.data[actual.triangleOffset + 15], -7.25);
});

for (const offset of [0, 8, 16, 232]) {
  test(`UV/output alias at float offset ${offset} preserves original read/write order`, () => {
    // Sparse indices reach UVs in the triangle area, not only the node header.
    const positions = Float32Array.from({ length: 600 }, (_, i) => (i % 17) / 32);
    const indices = Uint32Array.from({ length: 51 }, (_, i) => i * 3);
    const actual = candidate(positions, indices), reference = original(positions, indices);
    for (let frame = 0; frame < 3; frame++) {
      for (const packet of [actual, reference]) {
        packet.refit(positions, packet.data.subarray(offset), identity());
      }
      assert.deepEqual(bytes(actual.data), bytes(reference.data));
      positions[8] += 0.03125;
    }
    const uvs = new Float32Array(400);
    actual.refit(positions, uvs, identity()); reference.refit(positions, uvs, identity());
    assert.deepEqual(bytes(actual.data), bytes(reference.data));
  });
}
