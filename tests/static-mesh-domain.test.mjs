import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticMeshDomain as create } from '../engine/render/static-mesh-domain.mjs';
const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

test('outward F32 domain contains all vertices after arbitrary basis rotation', () => {
  const c = Math.cos(.71), s = Math.sin(.71), axes = [[c, 0, -s], [0, 1, 0], [s, 0, c]];
  const positions = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i * 1.71) * 65536);
  const domain = create([{ positions }], axes);
  assert.equal(domain.vertexCount, 1000); assert.equal(domain.scalarReplacementCertified, false);
  assert.ok(Object.isFrozen(domain) && Object.isFrozen(domain.axes[0]));
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) {
    const value = domain.axes[k].reduce((sum, v, j) => sum + v * positions[i + j], 0);
    assert.ok(Math.abs(value) <= domain.halfExtents[k]);
    assert.equal(Math.fround(domain.halfExtents[k]), domain.halfExtents[k]);
  }
  const before = domain.halfExtents.slice(); positions.fill(0); axes[0].fill(0);
  assert.deepEqual(domain.halfExtents, before);
});

test('zero-thickness and cancellation remain finite positive domains', () => {
  const domain = create([{ positions: new Float32Array([0, 0, 0, 1, 0, 1, -1, 0, -1]) }], identity);
  assert.ok(domain.halfExtents[1] >= .001);
  assert.ok(domain.halfExtents[0] >= 1 && domain.halfExtents[2] >= 1);
});

test('wrong coordinate type, global positions and malformed basis fail', () => {
  for (const positions of [new Float64Array(9), new Float32Array([1e12, 0, 0, 0, 0, 0, 0, 0, 0]), new Float32Array([NaN, 0, 0, 0, 0, 0, 0, 0, 0])])
    assert.throws(() => create([{ positions }], identity));
  assert.throws(() => create([{ positions: new Float32Array(9) }], [[2, 0, 0], [0, 1, 0], [0, 0, 1]]));
});
