import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { prepareGeographicSectorHeightBounds, isGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createOwnedPrimaryPlanetCover } from '../engine/terrain/planet-screen-error-cover.mjs';
import { cubePoint } from '../engine/geometry/cube-sphere.mjs';

const radius = 6371000;
const views = [{ position: { x: 0, y: 0, z: radius + 200000 },
  forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 }];
const options = { views, cells: 16, maxLeaves: 512, pixelError: .75 };

function fixture(width = 4, height = 2) {
  const relief = decodeGlobalRelief(encodeGlobalRelief(width, height,
    Float32Array.from({ length: width * height }, (_, i) => i * 2 - 40)));
  const snapshot = snapshotMeshReliefSource(relief, { radius });
  const generation = `owned-global-${width}x${height}`;
  const source = prepareGeographicSectorHeightBounds({ snapshot, generation });
  return { relief, snapshot, source, generation };
}

function geographic(p) {
  const length = Math.hypot(...p), direction = p.map(n => n / length);
  const horizontal = Math.hypot(direction[0], direction[2]);
  const latitude = horizontal < 1e-15 ? direction[1] >= 0 ? 90 : -90
    : Math.asin(Math.max(-1, Math.min(1, direction[1]))) * (180 / Math.PI);
  const rawLongitude = horizontal < 1e-15 ? 0 : Math.atan2(direction[0], direction[2]) * (180 / Math.PI);
  return [latitude === 0 ? 0 : latitude, ((rawLongitude % 360 + 540) % 360) - 180];
}

function checkCover(cover, canonical, generation) {
  assert.equal(cover.generation, generation);
  assert.equal(cover.screenError.generation, generation);
  assert.deepEqual(cover.plan, cover.screenError.plan);
  assert.ok(cover.meshes.length > 6 && cover.meshes.length <= 512);
  assert.equal(cover.meshes.length, cover.plan.cells.length);
  assert.ok(cover.screenError.maximumPixelError <= .75);
  assert.ok(cover.payloadBytes > 0 && cover.payloadBytes <= cover.upperPayloadBytes);
  for (const record of [cover, cover.screenError]) {
    for (const flag of ['gpuAdmitted', 'visibilityCertified', 'normalsCertified']) assert.equal(record[flag], false);
  }
  let stitchedVertices = 0, nonzeroHeights = 0;
  for (const [meshIndex, mesh] of cover.meshes.entries()) {
    assert.equal(mesh.generation, generation);
    assert.equal(mesh.radius, radius);
    assert.equal(mesh.cells, 16);
    const { face, level, x, y } = cover.plan.cells[meshIndex];
    assert.deepEqual(mesh.cell, { face, level, x, y });
    const count = mesh.cells + 1, gridVertices = count ** 2;
    stitchedVertices += mesh.heights.length - gridVertices;
    assert.equal(mesh.positions.length, mesh.heights.length * 3);
    assert.equal(mesh.bodyHigh.length, mesh.positions.length);
    assert.equal(mesh.bodyLow.length, mesh.positions.length);
    for (let vertex = 0; vertex < mesh.heights.length; vertex++) {
      const packedBody = [0, 1, 2].map(k => mesh.bodyHigh[vertex * 3 + k] + mesh.bodyLow[vertex * 3 + k]);
      const [lat, lon] = geographic(packedBody);
      const expected = canonical.sampleHeight(lat, lon);
      assert.ok(Math.abs(mesh.heights[vertex] - expected) < 1e-6, `canonical height ${meshIndex}/${vertex}`);
      assert.ok(Math.abs(Math.hypot(...packedBody) - radius - expected)
        <= mesh.maxBodySplitErrorMeters + 1e-6, `packed body height ${meshIndex}/${vertex}`);
      const localBody = [mesh.anchor.x, mesh.anchor.y, mesh.anchor.z].map((n, k) => n + mesh.positions[vertex * 3 + k]);
      assert.ok(Math.abs(Math.hypot(...localBody) - radius - expected)
        <= mesh.maxPackingErrorMeters + 1e-6, `packed local height ${meshIndex}/${vertex}`);
      if (vertex < gridVertices) {
        const i = vertex % count, j = Math.floor(vertex / count), denominator = 2 ** level * mesh.cells;
        const p = cubePoint(face, 2 * ((x * mesh.cells + i) / denominator) - 1,
          2 * ((y * mesh.cells + j) / denominator) - 1);
        assert.equal(mesh.heights[vertex], canonical.sampleHeight(...geographic(p)));
      }
      if (mesh.heights[vertex] !== 0) nonzeroHeights++;
    }
  }
  assert.ok(stitchedVertices > 0, 'actual stitched vertices checked');
  assert.ok(nonzeroHeights > 0, 'nonflat source cannot silently become zero relief');
}

for (const [width, height] of [[4, 2], [12, 6]]) {
  test(`owned ${width}x${height} primary cover packs the canonical immutable generation`, () => {
    const { source, relief, generation } = fixture(width, height);
    assert.equal(isGeographicSectorHeightBounds(source), true);
    assert.equal(source.verticalCrs, 3855);
    assert.ok(Object.isFrozen(source));
    checkCover(createOwnedPrimaryPlanetCover({ ...options, source }), relief, generation);
  });
}

test('fake, spread, inherited and proxy sources cannot forge owned identity', () => {
  const { source } = fixture();
  let calls = 0;
  const fake = { ...source, query() { calls++; throw Error('fake query invoked'); },
    sampleHeight() { calls++; throw Error('fake sampler invoked'); } };
  for (const candidate of [undefined, null, fake, { ...source }, Object.create(source), new Proxy(source, {})]) {
    assert.equal(isGeographicSectorHeightBounds(candidate), false);
    assert.throws(() => createOwnedPrimaryPlanetCover({ ...options, source: candidate }),
      { name: 'TypeError', message: /Owned geographic source required/ });
  }
  assert.equal(calls, 0);
});

test('caller malicious relief is ignored for both packed geometry and generation', () => {
  const { source, relief, generation } = fixture();
  let calls = 0;
  const malicious = { generation: 'foreign-generation',
    get verticalCrs() { calls++; throw Error('foreign CRS read'); },
    get sampleHeight() { calls++; throw Error('foreign sampler read'); } };
  checkCover(createOwnedPrimaryPlanetCover({ ...options, source, relief: malicious }), relief, generation);
  assert.equal(calls, 0);
});

test('snapshot byte and metadata mutation cannot change subsequent bounds or cooked geometry', () => {
  const { source, snapshot, relief, generation } = fixture();
  const before = createOwnedPrimaryPlanetCover({ ...options, source });
  const bounds = before.plan.cells.map(cell => source.query(cell));
  snapshot.source.bytes.fill(255);
  snapshot.source.kind = 'unsupported';
  snapshot.source = null;
  snapshot.radius = 100000;
  snapshot.schema = 999;
  before.plan.cells.forEach((cell, i) => assert.deepEqual(source.query(cell), bounds[i]));
  const after = createOwnedPrimaryPlanetCover({ ...options, source });
  assert.deepEqual(after, before);
  checkCover(after, relief, generation);
});

test('leaf, level and payload budget failures return no partial cover and preserve the owned source', () => {
  const { source, relief, generation } = fixture();
  const cell = { face: 'pz', level: 0, x: 0, y: 0 };
  const bounds = source.query(cell), height = source.sampleHeight(0, 0);
  for (const budget of [{ maxLeaves: 6 }, { maxLevel: 0 }, { maxPayloadBytes: 1 }]) {
    let published;
    assert.throws(() => { published = createOwnedPrimaryPlanetCover({ ...options, source, ...budget }); },
      { name: 'RangeError', message: /budget/i });
    assert.equal(published, undefined);
    assert.deepEqual(source.query(cell), bounds);
    assert.equal(source.sampleHeight(0, 0), height);
    assert.equal(isGeographicSectorHeightBounds(source), true);
  }
  checkCover(createOwnedPrimaryPlanetCover({ ...options, source }), relief, generation);
});

test('source index budget failure publishes no partial provider and leaves snapshot reusable', () => {
  const { source, snapshot, generation } = fixture();
  const before = structuredClone(snapshot);
  let published;
  assert.throws(() => {
    published = prepareGeographicSectorHeightBounds({ snapshot, generation, maxIndexBytes: 1 });
  }, { name: 'RangeError', message: /budget/i });
  assert.equal(published, undefined);
  assert.equal(isGeographicSectorHeightBounds(published), false);
  assert.deepEqual(snapshot, before);
  const restored = prepareGeographicSectorHeightBounds({ snapshot, generation });
  assert.equal(isGeographicSectorHeightBounds(restored), true);
  assert.equal(restored.sampleHeight(0, 0), source.sampleHeight(0, 0));
});
