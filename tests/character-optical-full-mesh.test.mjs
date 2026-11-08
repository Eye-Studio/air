import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCharacterVisibilityPose } from '../tools/helpers/character-visibility-reference.mjs';
import { createCharacterOpticalPoseHistory } from '../engine/character/optical-pose-history.mjs';

test('actual full FBX posed history matches every CPU BVH triangle and survives root motion/origin rebasing', async () => {
  const before = await loadCharacterVisibilityPose(.25), after = await loadCharacterVisibilityPose(1.25);
  assert.equal(before.sourceAsset.sha256, '6263cbce830f9290bc7c813743125afe82d08197173588f746865ae462292916');
  assert.equal(before.vertexCount, 65691); assert.equal(before.triangleCount, 94800);
  assert.deepEqual(after.indices, before.indices);
  assert.ok(before.positions.filter((v, i) => v !== after.positions[i]).length > 100, 'Use distinct actual skinned poses');
  const history = createCharacterOpticalPoseHistory({ indices: before.indices, vertexCount: before.vertexCount });
  assert.equal(history.getStatus().bytes, 0); history.prepare({ enabled: true });
  assert.equal(history.getStatus().bytes, 4291008);
  const c = Math.cos(.31), s = Math.sin(.31);
  const oldModel = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 2.125, -.75, 1.5, 1]);
  const newModel = new Float32Array([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 9, 1, -3, 1]);
  const origin = { x: 1e12, y: -2e12, z: 3e12 };
  const first = history.snapshot({ positions: before.positions, modelMatrix: oldModel, renderOrigin: origin, generation: 1 });
  first.commit();
  const second = history.snapshot({ positions: after.positions, modelMatrix: newModel, renderOrigin: origin, generation: 2 });
  assert.equal(second.previousValid, true);
  const packet = second.previousGeometry.data, vertices = new Float32Array(packet.buffer, packet[4] * 4, before.vertexCount * 3);
  const bvh = before.packet.refit(before.positions, before.uvs, oldModel);
  let currentRootWouldDiffer = 0;
  for (let tri = 0; tri < before.triangleCount; tri++) for (let corner = 0; corner < 3; corner++) {
    const vertex = packet[packet[5] + tri * 3 + corner]; assert.equal(vertex, before.indices[tri * 3 + corner]);
    for (let axis = 0; axis < 3; axis++)
      assert.equal(vertices[vertex * 3 + axis], bvh.data[bvh.triangleOffset + tri * 16 + corner * 3 + axis]);
    const x = after.positions[vertex * 3], y = after.positions[vertex * 3 + 1], z = after.positions[vertex * 3 + 2];
    if (vertices[vertex * 3] !== Math.fround(newModel[12] + newModel[0] * x + newModel[4] * y + newModel[8] * z)) currentRootWouldDiffer++;
  }
  assert.ok(currentRootWouldDiffer > 10000); second.discard();
  const nextOrigin = { x: origin.x + 16, y: origin.y - 8, z: origin.z + 32 };
  const rebased = history.snapshot({ positions: after.positions, modelMatrix: newModel, renderOrigin: nextOrigin, generation: 2 });
  const d = rebased.previousGeometry.data, result = new Float32Array(d.buffer, d[4] * 4, before.positions.length);
  const delta = [-16, 8, -32];
  for (let i = 0; i < before.vertexCount; i++) for (let axis = 0; axis < 3; axis++) {
    const expected = Math.fround(oldModel[12 + axis] + oldModel[axis] * before.positions[i * 3]
      + oldModel[4 + axis] * before.positions[i * 3 + 1] + oldModel[8 + axis] * before.positions[i * 3 + 2] + delta[axis]);
    assert.equal(result[i * 3 + axis], expected);
  }
  rebased.discard(); history.prepare({ enabled: false }); assert.equal(history.getStatus().bytes, 0); history.dispose();
});
