import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';

function positionsForTriCount(triCount) {
  const verts = triCount * 3;
  const positions = new Float32Array(verts * 3);
  for (let t = 0; t < triCount; t++) {
    const base = t * 9;
    const ox = t * 2;
    positions[base] = ox;
    positions[base + 1] = 0;
    positions[base + 2] = 0;
    positions[base + 3] = ox + 1;
    positions[base + 4] = 0;
    positions[base + 5] = 0;
    positions[base + 6] = ox;
    positions[base + 7] = 1;
    positions[base + 8] = 0;
  }
  return positions;
}

function sequentialIndices(triCount, Type = Uint32Array) {
  const indices = new Type(triCount * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return indices;
}

function leafAndInternalMaps(data, nodeCount) {
  const isLeaf = new Uint8Array(nodeCount);
  const depthOf = new Int32Array(nodeCount).fill(-1);
  function walk(node, depth) {
    depthOf[node] = depth;
    const tri = data[node * 8 + 7] | 0;
    if (tri >= 0) {
      isLeaf[node] = 1;
      return;
    }
    const left = node + 1;
    const right = data[left * 8 + 3] | 0;
    walk(left, depth + 1);
    walk(right, depth + 1);
  }
  walk(0, 0);
  return { isLeaf, depthOf };
}

function assertReductionDeps(plan, packet) {
  const { isLeaf } = leafAndInternalMaps(packet.data, packet.nodeCount);
  const passOf = new Int32Array(packet.nodeCount).fill(-1);
  for (let pass = 0; pass < plan.levels.length; pass++) {
    const { offset, count } = plan.levels[pass];
    for (let i = 0; i < count; i++) {
      const node = plan.metadata[offset + i];
      assert.equal(isLeaf[node], 0, `level entry ${node} must be internal`);
      const left = node + 1;
      const right = packet.data[left * 8 + 3] | 0;
      if (!isLeaf[left]) {
        assert.ok(passOf[left] >= 0, `left ${left} missing prior pass`);
        assert.ok(passOf[left] < pass, `left ${left} not from deeper pass`);
      }
      if (!isLeaf[right]) {
        assert.ok(passOf[right] >= 0, `right ${right} missing prior pass`);
        assert.ok(passOf[right] < pass, `right ${right} not from deeper pass`);
      }
      passOf[node] = pass;
    }
  }
  for (let n = 0; n < packet.nodeCount; n++) {
    if (!isLeaf[n]) assert.ok(passOf[n] >= 0, `internal ${n} never scheduled`);
  }
}

test('one-triangle BVH: indices, unique leaf, empty internal levels', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);
  const packet = createCharacterShadowBvh(positions, indices);
  const plan = createCharacterShadowGpuPlan(packet, indices, 3);

  assert.equal(plan.nodeCount, 1);
  assert.equal(plan.triCount, 1);
  assert.equal(plan.vertexCount, 3);
  assert.equal(plan.triangleOffset, 8);
  assert.deepEqual([...plan.metadata], [0, 1, 2, 0]);
  assert.deepEqual(plan.levels, []);
});

test('non-power-of-two trees: complete partition and reduction deps', () => {
  for (const triCount of [2, 3, 5, 6, 7, 9]) {
    const positions = positionsForTriCount(triCount);
    const indices = sequentialIndices(triCount, triCount > 2 ? Uint16Array : Uint32Array);
    const packet = createCharacterShadowBvh(positions, indices);
    const plan = createCharacterShadowGpuPlan(packet, indices, triCount * 3);

    assert.equal(plan.nodeCount, triCount * 2 - 1);
    assert.equal(plan.triCount, triCount);
    assert.equal(plan.metadata.length, triCount * 3 + triCount + (plan.nodeCount - triCount));

    for (let i = 0; i < triCount * 3; i++) {
      assert.equal(plan.metadata[i], indices[i]);
    }
    const leaves = new Set();
    for (let t = 0; t < triCount; t++) {
      const leaf = plan.metadata[triCount * 3 + t];
      assert.ok(leaf >= 0 && leaf < plan.nodeCount);
      assert.equal(packet.data[leaf * 8 + 7] | 0, t);
      leaves.add(leaf);
    }
    assert.equal(leaves.size, triCount);

    let covered = 0;
    for (const level of plan.levels) {
      assert.ok(level.count > 0);
      covered += level.count;
      assert.ok(level.offset + level.count <= plan.metadata.length);
    }
    assert.equal(covered, plan.nodeCount - triCount);
    assertReductionDeps(plan, packet);
  }
});

test('caller mutation of indices/packet does not corrupt plan snapshot', () => {
  const positions = positionsForTriCount(4);
  const indices = sequentialIndices(4);
  const packet = createCharacterShadowBvh(positions, indices);
  const plan = createCharacterShadowGpuPlan(packet, indices, 12);
  const metaCopy = Uint32Array.from(plan.metadata);

  indices[0] = 99;
  indices[1] = 98;
  packet.data[3] = 123;
  packet.data[7] = -99;
  packet.nodeCount = 0;
  packet.triCount = 0;

  assert.deepEqual([...plan.metadata], [...metaCopy]);
  assert.equal(plan.nodeCount, 7);
  assert.equal(plan.triCount, 4);
  assert.equal(plan.metadata[0], 0);
  assert.equal(plan.metadata[1], 1);
  assert.equal(plan.metadata[2], 2);
});

test('rejects malformed indices, escape, duplicate leaves, and shape', () => {
  const positions = positionsForTriCount(3);
  const indices = sequentialIndices(3);
  const packet = createCharacterShadowBvh(positions, indices);

  assert.throws(
    () => createCharacterShadowGpuPlan(packet, [0, 1, 2, 3, 4, 5, 6, 7, 8], 9),
    /Uint16Array|Uint32Array/,
  );
  assert.throws(
    () => createCharacterShadowGpuPlan(packet, new Uint32Array([0, 1, 2]), 9),
    /triCount\*3/,
  );
  assert.throws(
    () => createCharacterShadowGpuPlan(packet, new Uint32Array([0, 1, 9, 3, 4, 5, 6, 7, 8]), 9),
    /out of range/,
  );

  const badEscape = {
    nodeCount: packet.nodeCount,
    triangleOffset: packet.triangleOffset,
    triCount: packet.triCount,
    data: new Float32Array(packet.data),
  };
  // Corrupt leaf 1 escape (must be 2).
  let leafNode = -1;
  for (let i = 0; i < badEscape.nodeCount; i++) {
    if ((badEscape.data[i * 8 + 7] | 0) >= 0) {
      leafNode = i;
      break;
    }
  }
  assert.ok(leafNode >= 0);
  badEscape.data[leafNode * 8 + 3] = leafNode + 2;
  assert.throws(
    () => createCharacterShadowGpuPlan(badEscape, indices, 9),
    /escape must be node\+1/,
  );

  const dup = {
    nodeCount: packet.nodeCount,
    triangleOffset: packet.triangleOffset,
    triCount: packet.triCount,
    data: new Float32Array(packet.data),
  };
  const leaves = [];
  for (let i = 0; i < dup.nodeCount; i++) {
    const tri = dup.data[i * 8 + 7] | 0;
    if (tri >= 0) leaves.push(i);
  }
  assert.ok(leaves.length >= 2);
  dup.data[leaves[1] * 8 + 7] = dup.data[leaves[0] * 8 + 7];
  assert.throws(
    () => createCharacterShadowGpuPlan(dup, indices, 9),
    /duplicate leaf/,
  );

  const badShape = {
    nodeCount: packet.nodeCount,
    triangleOffset: packet.triangleOffset,
    triCount: packet.triCount,
    data: new Float32Array(packet.data.length + 8),
  };
  badShape.data.set(packet.data);
  assert.throws(
    () => createCharacterShadowGpuPlan(badShape, indices, 9),
    /bounded shape/,
  );

  const badOffset = {
    nodeCount: packet.nodeCount,
    triangleOffset: packet.triangleOffset + 8,
    triCount: packet.triCount,
    data: new Float32Array(packet.data),
  };
  assert.throws(
    () => createCharacterShadowGpuPlan(badOffset, indices, 9),
    /triangleOffset/,
  );

  const badNodes = {
    nodeCount: packet.nodeCount + 1,
    triangleOffset: (packet.nodeCount + 1) * 8,
    triCount: packet.triCount,
    data: new Float32Array((packet.nodeCount + 1) * 8 + packet.triCount * 16),
  };
  assert.throws(
    () => createCharacterShadowGpuPlan(badNodes, indices, 9),
    /2\*triCount-1/,
  );
});
