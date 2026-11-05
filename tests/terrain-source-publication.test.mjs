import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainMeshResidency } from '../rhi/terrain-mesh-residency.mjs';
import { createTerrainSourcePublication } from '../rhi/terrain-source-publication.mjs';
function patch(height = 0) {
  return { grid: { cells: 2, count: 3, spacing: 2, halfExtent: 2, minX: -2, maxX: 2, minZ: -2, maxZ: 2 },
    frame: { origin: { x: 6371000, y: 0, z: 0 }, east: { x: 0, y: 0, z: 1 },
      up: { x: 1, y: 0, z: 0 }, south: { x: 0, y: 1, z: 0 } },
    mesh: { vertexCount: 9, triangleCount: 8,
      positions: new Float64Array(Array.from({ length: 9 }, (_, i) => [-2 + i % 3 * 2, height + (i % 2) / 4, -2 + Math.floor(i / 3) * 2]).flat()),
      indices: new Uint32Array([0,3,1,1,3,4,1,4,2,2,4,5,3,6,4,4,6,7,4,7,5,5,7,8]) } };
}
function fixture() {
  const writes = [], destroyed = [];
  const owner = createTerrainMeshResidency({ maxBytes: 4096,
    allocate(packet) { const buffer = { data: packet.data.slice() }; writes.push(buffer); return buffer; },
    destroy(buffer) { destroyed.push(buffer); } });
  return { publication: createTerrainSourcePublication({ owner }), writes, destroyed };
}
const publish = (p, source, options) => { const tx = p.prepare(source, options); tx.commit(); tx.dispose(); return tx; };

test('source publication keeps mesh origin stable across changing camera origins and skips packing/upload', async () => {
  const { publication, writes } = fixture(), source = patch();
  const a = publish(publication, source, { renderOrigin: { x: 6371001, y: 0, z: 0 } });
  // Snapshot/cache must not re-read mutable source on camera movement.
  for (let i = 1; i < source.mesh.positions.length; i += 3) source.mesh.positions[i] = NaN;
  const b = publish(publication, source, { previousPatch: source, renderOrigin: { x: 6371100, y: 5, z: 8 } });
  assert.equal(b.reused, true); assert.equal(writes.length, 1);
  assert.equal(a.resource, b.resource); assert.deepEqual(b.metadata.renderOrigin, [6371000, 0, 0]);
  assert.throws(() => publication.prepare(source, { revision: 1 }), /height/);
  assert.equal(publication.stats().active.source, source);
  publication.dispose(); await publication.whenIdle();
});

test('source/LOD/revision replacement, rollback and stale transaction guards retain active source', async () => {
  const { publication, writes, destroyed } = fixture(), first = patch(), next = patch(2);
  publish(publication, first);
  const tx = publication.prepare(next, { previousPatch: first });
  assert.equal(publication.stats().active.source, first);
  assert.throws(() => publication.prepare(next), /unfinished/);
  tx.commit(); assert.equal(publication.stats().active.source, next);
  tx.rollback(); tx.dispose(); assert.equal(publication.stats().active.source, first);
  assert.equal(destroyed.length, 1); assert.throws(() => tx.commit(), /closed/);
  assert.throws(() => publication.prepare(next, { previousPatch: {} }), /mismatch/);
  publish(publication, first, { lod: 1 });
  publish(publication, first, { lod: 1, revision: 1 });
  assert.equal(writes.length, 4);
  publication.dispose(); await publication.whenIdle(); assert.equal(destroyed.length, 4);
});

test('publication teardown retains submitted leases and rejects invalid or disposed requests', async () => {
  const { publication, destroyed } = fixture(), first = patch(); publish(publication, first);
  for (const options of [{ revision: -1 }, { lod: 2 }, { lod: Infinity }]) assert.throws(() => publication.prepare(first, options));
  const lease = publication.acquire(); const candidate = publication.prepare(patch(2));
  publication.dispose(); publication.dispose(); candidate.dispose();
  assert.equal(destroyed.length, 1);
  await assert.rejects(publication.whenIdle(), /unreleased/);
  lease.release(Promise.resolve()); await publication.whenIdle(); assert.equal(destroyed.length, 2);
  assert.throws(() => publication.prepare(first), /disposed/);
  assert.throws(() => publication.acquire(), /disposed/);
});
