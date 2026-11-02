import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { CUBE_FACES, cubePoint } from '../engine/geometry/cube-sphere.mjs';
import { createPointPolynomialFixture } from './helpers/point-polynomial-source.mjs';

const generation = 'geographic-sector-test';
const prepare = (fixture, options = {}) => prepareGeographicSectorHeightBounds({
  snapshot: fixture.snapshot, generation, ...options,
});

function cellAt(latitude, longitude, level = 14) {
  const phi = latitude * Math.PI / 180, lambda = longitude * Math.PI / 180;
  const x = Math.cos(phi) * Math.sin(lambda), y = Math.sin(phi), z = Math.cos(phi) * Math.cos(lambda);
  const scale = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  let face, u, v;
  if (scale === Math.abs(z)) { face = z > 0 ? 'pz' : 'nz'; u = z > 0 ? x / scale : -x / scale; v = y / scale; }
  else if (scale === Math.abs(x)) { face = x > 0 ? 'px' : 'nx'; u = x > 0 ? -z / scale : z / scale; v = y / scale; }
  else { face = y > 0 ? 'py' : 'ny'; u = x / scale; v = y > 0 ? -z / scale : z / scale; }
  const count = 2 ** level;
  return { face, level, x: Math.min(count - 1, Math.floor((u + 1) * count / 2)),
    y: Math.min(count - 1, Math.floor((v + 1) * count / 2)) };
}

function assertHeight(range, height, context) {
  assert.ok(Number.isFinite(range.minimum) && Number.isFinite(range.maximum));
  assert.ok(height >= range.minimum && height <= range.maximum,
    JSON.stringify({ ...context, height, minimum: range.minimum, maximum: range.maximum }));
}

function checkCell(fixture, index, cell, divisions = 8) {
  const range = index.query(cell), count = 2 ** cell.level;
  assert.ok(Object.isFrozen(range));
  assert.equal(range.generation, generation);
  assert.equal(range.gpuAdmitted, false);
  for (let y = 0; y <= divisions; y++) for (let x = 0; x <= divisions; x++) {
    const p = cubePoint(cell.face, 2 * (cell.x + x / divisions) / count - 1,
      2 * (cell.y + y / divisions) / count - 1);
    const latitude = Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180 / Math.PI;
    const longitude = Math.atan2(p[0], p[2]) * 180 / Math.PI;
    const height = fixture.relief.sampleHeight(latitude, longitude);
    assert.equal(index.sampleHeight(latitude, longitude), height);
    assertHeight(range, height, { cell, latitude, longitude });
  }
  return range;
}

test('distant cells exclude the point source rather than carrying whole-source peaks', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  const range = checkCell(fixture, index, cellAt(0, 0));
  assert.equal(range.pointIncluded, false);
  assert.equal(range.pointVisitedNodes, 0);
  assert.equal(range.pointScope, 'geographic-source-only');
  assert.ok(range.maximum < fixture.field.minimum);
  assert.equal(index.pointCount, 1);
  assert.ok(Object.isFrozen(index));
  assert.equal(index.gpuAdmitted, false);
  assert.equal(index.visibilityCertified, false);
});

test('containing cells enclose canonical point interiors and parent/point blend heights', () => {
  const fixture = createPointPolynomialFixture({ origin: [12, 40] }), index = prepare(fixture);
  for (const [x, y] of [[0, 0], [0.5, 2], [2, 2], [4, 4], [7.5, 6], [8, 8]]) {
    const latitude = 40 - y * .02, longitude = 12 + x * .02;
    const range = checkCell(fixture, index, cellAt(latitude, longitude));
    assert.equal(range.pointIncluded, true);
    assert.ok(range.pointVisitedNodes > 0);
    assertHeight(range, fixture.relief.sampleHeight(latitude, longitude), { x, y });
    assert.ok(range.maximum <= fixture.field.maximum + range.arithmeticReserveMeters);
  }
  const point = fixture.field.sample(39.92, 12.08);
  assert.equal(point.weight, 1);
  assert.equal(index.sampleHeight(39.92, 12.08), point.height);
});

test('origin 179.9 support crosses the dateline with equivalent wrapped canonical heights', () => {
  const fixture = createPointPolynomialFixture({ origin: [179.9, 40] }), index = prepare(fixture);
  for (const longitude of [179.91, 179.99, 180, 180.01, 180.05]) {
    const wrapped = longitude > 180 ? longitude - 360 : longitude;
    const range = checkCell(fixture, index, cellAt(39.92, wrapped), 12);
    assert.equal(range.pointIncluded, true);
    const height = fixture.relief.sampleHeight(39.92, wrapped);
    assertHeight(range, height, { longitude, wrapped });
    assert.ok(Math.abs(index.sampleHeight(39.92, longitude) - height) < 1e-8,
      'wrapped geographic coordinates agree within f64 arithmetic noise');
  }
  assert.equal(index.query(cellAt(39.92, -179.8)).pointIncluded, false);
});

test('closed cube samples cover all faces, shared edges, exact poles and local support', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  for (const face of CUBE_FACES) {
    checkCell(fixture, index, { face, level: 0, x: 0, y: 0 }, 24);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      checkCell(fixture, index, { face, level: 2, x, y }, 8);
    }
  }
  for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) {
    checkCell(fixture, index, cellAt(40 - y * .02, 179.9 + x * .02), 4);
  }
});

test('prepared bounds and sampler own all snapshot bytes and coordinate metadata', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  const cells = [cellAt(39.92, 179.98), cellAt(0, 0)];
  const before = cells.map(cell => index.query(cell));
  const height = index.sampleHeight(39.92, 179.98);
  const innerOpaqueRadius = index.innerOpaqueRadius;
  fixture.snapshot.source.field.bytes.fill(0);
  fixture.snapshot.source.parent.bytes.fill(255);
  fixture.snapshot.source.field.metadata.origin.fill(0);
  fixture.snapshot.source.field.metadata.step.fill(1);
  fixture.snapshot.source.field.blendCells = 4;
  fixture.snapshot.source.parent.kind = 'unsupported';
  fixture.snapshot.source = null;
  fixture.snapshot.radius = 100000;
  cells.forEach((cell, i) => assert.deepEqual(index.query(cell), before[i]));
  assert.equal(index.sampleHeight(39.92, 179.98), height);
  assert.equal(index.radius, 6371000);
  assert.equal(index.innerOpaqueRadius, innerOpaqueRadius);
});

test('owned opaque radius remains below the canonical global minimum with reserve', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  const header = fixture.relief.gpuPacket(6371000);
  assert.ok(Number.isFinite(index.innerOpaqueRadius) && index.innerOpaqueRadius > 0);
  assert.ok(index.innerOpaqueRadius < 6371000 + header[4]);
  for (const face of CUBE_FACES) for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) {
    const p = cubePoint(face, x / 4 - 1, y / 4 - 1);
    const latitude = Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180 / Math.PI;
    const longitude = Math.atan2(p[0], p[2]) * 180 / Math.PI;
    assert.ok(index.innerOpaqueRadius < 6371000 + fixture.relief.sampleHeight(latitude, longitude));
  }
});

test('small nonpolar refinement encloses canonical heights and budget fallback stays conservative', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  const local = checkCell(fixture, index, cellAt(39.92, 179.98, 18), 16);
  assert.equal(local.interpolationTightened, true);
  const broad = checkCell(fixture, index, cellAt(39.92, 179.98, 5), 16);
  assert.equal(broad.interpolationTightened, false);
  assert.equal(broad.pointIncluded, true);
  // Sparse cube samples can miss a tiny patch; independently check its nodes.
  for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) {
    const latitude = 40 - y * .02, longitude = 179.9 + x * .02;
    const r = broad.geographicBounds;
    const unwrapped = longitude + 360 * Math.ceil((r.west - longitude) / 360);
    if (latitude >= r.south && latitude <= r.north && unwrapped <= r.east) {
      assertHeight(broad, fixture.relief.sampleHeight(latitude, longitude), { x, y });
    }
  }
});

test('global-only snapshot retains canonical bounds without a point index', () => {
  const fixture = createPointPolynomialFixture();
  const parent = fixture.relief.parentRelief;
  const globalFixture = { relief: parent, snapshot: snapshotMeshReliefSource(parent, { radius: 6371000 }) };
  const index = prepare(globalFixture), range = checkCell(globalFixture, index, cellAt(90, 0));
  assert.equal(index.pointCount, 0);
  assert.equal(range.pointScope, 'none');
  assert.equal(range.pointIncluded, false);
  assert.equal(range.pointVisitedNodes, 0);
});

test('camera-composed source rejects rather than silently dropping camera support', () => {
  const actor = createPointPolynomialFixture({ origin: [12, 40] });
  const camera = createPointPolynomialFixture({ origin: [20, 40] });
  const relief = composePointReliefCamera(actor.relief, camera.relief, { radius: 6371000 });
  const snapshot = snapshotMeshReliefSource(relief, { radius: 6371000 });
  assert.throws(() => prepareGeographicSectorHeightBounds({ snapshot, generation }), /unsupported source/);
});

test('invalid and insufficient aggregate index budgets reject; exact aggregate budget succeeds', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  for (const maxIndexBytes of [0, -1, 1.5, NaN, Infinity, 64 * 1024 * 1024 + 1, '1024', null, 1, index.indexBytes - 1]) {
    assert.throws(() => prepare(fixture, { maxIndexBytes }), { name: 'RangeError' });
  }
  const exact = prepare(fixture, { maxIndexBytes: index.indexBytes });
  assert.equal(exact.indexBytes, index.indexBytes);
  assert.deepEqual(exact.query(cellAt(39.92, 179.98)), index.query(cellAt(39.92, 179.98)));
  for (const invalid of ['', null, 'bad\nidentity']) {
    assert.throws(() => prepare(fixture, { generation: invalid }));
  }
});

test('grid variation equals the maximum dyadic child enclosure at cells 2 and 4', () => {
  const fixture = createPointPolynomialFixture(), index = prepare(fixture);
  for (const cells of [2, 4]) for (const cell of [cellAt(39.92, 179.98, 12),
    cellAt(0, 0, 6), { face: 'py', level: 0, x: 0, y: 0 },
    { face: 'ny', level: 0, x: 0, y: 0 }]) {
    const result = index.queryGridVariation(cell, cells);
    assert.ok(Object.isFrozen(result));
    assert.equal(result.generation, generation);
    assert.equal(result.queries, cells * cells);
    let expected = 0;
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      const child = { face: cell.face, level: cell.level + Math.log2(cells),
        x: cell.x * cells + x, y: cell.y * cells + y };
      const bounds = checkCell(fixture, index, child, 8);
      expected = Math.max(expected, bounds.maximum - bounds.minimum);
      let low = Infinity, high = -Infinity;
      const count = 2 ** child.level;
      for (let sy = 0; sy <= 8; sy++) for (let sx = 0; sx <= 8; sx++) {
        const p = cubePoint(child.face, 2 * (child.x + sx / 8) / count - 1,
          2 * (child.y + sy / 8) / count - 1);
        const lat = Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180 / Math.PI;
        const lon = Math.atan2(p[0], p[2]) * 180 / Math.PI;
        const h = fixture.relief.sampleHeight(lat, lon);
        low = Math.min(low, h); high = Math.max(high, h);
      }
      assert.ok(high - low <= result.maximumVariation,
        JSON.stringify({ cell, cells, child, low, high, result }));
    }
    assert.equal(result.maximumVariation, expected,
      'exact aggregation of conservative child bounds, not exact source extrema');
  }
});

test('grid variation rejects invalid grid sizes and out-of-domain levels', () => {
  const index = prepare(createPointPolynomialFixture()), cell = cellAt(0, 0);
  for (const cells of [undefined, null, 0, 1, -2, 3, 6, 129, 256, 2.5, NaN, Infinity, '4']) {
    assert.throws(() => index.queryGridVariation(cell, cells), { name: 'RangeError' });
  }
  for (const [level, cells] of [[30, 2], [29, 4], [24, 128], [-1, 2], [1.5, 2],
    [NaN, 2], [Infinity, 2], [null, 2], [false, 2]]) {
    assert.throws(() => index.queryGridVariation({ face: 'pz', level, x: 0, y: 0 }, cells),
      { name: 'RangeError' }, `invalid parent level ${String(level)}, cells ${cells}`);
  }
  const boundary = index.queryGridVariation({ face: 'pz', level: 29, x: 0, y: 0 }, 2);
  assert.ok(Number.isFinite(boundary.maximumVariation) && boundary.maximumVariation >= 0);
});
