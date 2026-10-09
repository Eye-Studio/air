import test from 'node:test';
import assert from 'node:assert/strict';
import { skinVertices } from '../engine/character/skinning.mjs';

test('skin normal fast path retains hypot semantics for extreme and zero normals', () => {
  const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  for (const value of [0, 1, 1e-200, 1e200]) {
    const normal = [value, -value, value * .5];
    const data = {vertexCount:1, bindPositions:[0,0,0], bindNormals:normal,
      skinIndices:[0,0,0,0], skinWeights:[1,0,0,0]};
    const positions = new Float32Array(3), normals = new Float32Array(3);
    skinVertices(data, identity, identity, identity, positions, normals);
    const length = Math.hypot(...normal) || 1;
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(normals[i] - normal[i]/length) < 1e-7);
      assert.ok(Number.isFinite(normals[i]));
    }
  }
});
