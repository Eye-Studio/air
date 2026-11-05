import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoundaryLockedGridLods } from '../engine/terrain/boundary-locked-lod.mjs';
import { packIndexedTerrainMesh } from '../rhi/indexed-terrain-mesh.mjs';
import { createIndexedTerrainFixture, analyzeIndexedTerrainFixture } from '../tools/indexed-terrain-fixture.mjs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const frame = { cells: 4, spacing: .3, cellOriginX: 0, cellOriginZ: 0,
  regionOrigin: { x: 1e9, y: 6371000, z: -1e9 }, renderOrigin: { x: 1e9, y: 6371000, z: -1e9 },
  east: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, south: { x: 0, y: 0, z: 1 } };
const lod = createBoundaryLockedGridLods({ cells: 4, spacing: .3, heights: new Float32Array(25) });

test('shared integer lattice yields identical packed boundary bits across different LODs', () => {
  const a = lod.copyMesh('stride-1'), b = lod.copyMesh('stride-4');
  const pa = packIndexedTerrainMesh(a, frame), pb = packIndexedTerrainMesh(b, { ...frame, cellOriginX: 4 });
  const edge = (m, p, column) => Array.from(m.sourceVertexIds).flatMap((id, i) => id % 5 === column
    ? [Array.from(new Uint32Array(p.positions.buffer, i * 12, 3))] : []).sort((a, b) => a[2] - b[2]);
  assert.deepEqual(edge(a, pa, 4), edge(b, pb, 0));
  assert.ok(pa.errorMeters >= a.errorMeters);
  assert.ok(pa.constructionErrorMeters > 0);
  a.indices.fill(0); assert.notDeepEqual(pa.indices, a.indices);
  for (const f of [{ ...frame, up: { x: 0, y: 2, z: 0 } }, { ...frame, cellOriginX: .5 },
    { ...frame, south: { x: 0, y: 0, z: -1 } }]) assert.throws(() => packIndexedTerrainMesh(b, f));
  b.positions[0] += .1; assert.throws(() => packIndexedTerrainMesh(b, frame), /identity/);
});

test('GPU fixture is explicit and its analyzer refuses incomplete or wrong-source reports', async () => {
  const fixture = await createIndexedTerrainFixture();
  assert.deepEqual(fixture.plan.variants.map(v => v.id), ['reference', 'mixed', 'gap-control', 'restored']);
  assert.throws(() => analyzeIndexedTerrainFixture({}, fixture), /matching/);
  assert.ok(fixture.errors.rightCoarse > 0);
  assert.equal(fixture.plan.variants[1].meshes[1].indices.length, 256 * 3);
});

test('retained real GPU readback passes independent depth/coverage and rejects common-mode false passes', async () => {
  const result = JSON.parse(gunzipSync(readFileSync(new URL('../docs/evidence/indexed-terrain-aligned-20261105.json.gz', import.meta.url))));
  const fixture = await createIndexedTerrainFixture();
  const accepted = analyzeIndexedTerrainFixture(result, fixture);
  assert.equal(accepted.holes, 0); assert.equal(accepted.negativeHoles, 256);
  assert.ok(accepted.maxOracleError < 1e-6); assert.ok(accepted.restoredExact);
  function update(variant, fn) {
    const data = new Float32Array(Uint32Array.from(variant.words).buffer);
    fn(data); variant.words = Array.from(new Uint32Array(data.buffer));
    variant.sha256 = createHash('sha256').update(new Uint32Array(data.buffer)).digest('hex');
  }
  const blank = structuredClone(result);
  update(blank.variants[2], data => data.fill(0));
  assert.throws(() => analyzeIndexedTerrainFixture(blank, fixture), /unrelated coverage/);
  const flat = structuredClone(result);
  for (const variant of flat.variants) update(variant, data => {
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 1) data[i] = .5;
  });
  assert.throws(() => analyzeIndexedTerrainFixture(flat, fixture), /reference depth/);
  const omitted = structuredClone(result); omitted.variants[1].words.pop();
  assert.throws(() => analyzeIndexedTerrainFixture(omitted, fixture), /word readback/);
});
