import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { prepareReliefCoreSourceCover, lookupReliefCoreSourceCover, exportReliefCoreSourceGrid } from '../tools/relief-core-source-cover.mjs';

function fixture(shift = 0) {
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8)));
  const bytes = new Uint8Array(33 * 33 * 4), view = new DataView(bytes.buffer);
  for (let y = 0; y < 33; y++) for (let x = 0; x < 33; x++) view.setFloat32((y * 33 + x) * 4, 100 + shift + x + 2 * y, true);
  const field = createPointHeightField(bytes, { width: 33, height: 33, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [0, 1], step: [.01, -.01] }, { blendCells: 1 });
  return prepareCapturedHeightHierarchies(createPointRelief(base, field, { radius: 6371000 }).gpuPacket(6371000));
}
const coordinate = (x, y) => ({ x: [x, x], y: [y, y] });
test('one immutable source cover bounds many independent queries', () => {
  const snapshot = fixture(), cover = prepareReliefCoreSourceCover(snapshot, { maxNodes: 63 });
  assert.equal(cover.nodes.length, 63); assert.ok(cover.nodes.every(n => n.height !== null));
  for (let x = 2; x <= 30; x += 2) for (let y = 2; y <= 30; y += 2) {
    const result = lookupReliefCoreSourceCover(cover, coordinate(x, y), [300, 300]);
    const height = 100 + x + 2 * y;
    assert.ok(result.height[0] <= height && result.height[1] >= height);
    assert.ok(result.field[0] <= 300 - height && result.field[1] >= 300 - height);
  }
  assert.equal(cover.logicalSha256, snapshot.logicalSha256);
  assert.equal(cover.finiteParentRequired, true); assert.equal(cover.canRejectRay, false);
  assert.ok(Object.isFrozen(cover.frame) && Object.isFrozen(cover.nodes[0].coordinate.x));
});
test('shared split faces union both children and generation changes do not alias', () => {
  const first = prepareReliefCoreSourceCover(fixture(), { maxNodes: 3 });
  const second = prepareReliefCoreSourceCover(fixture(1000), { maxNodes: 3 });
  const query = coordinate(16, 16), a = lookupReliefCoreSourceCover(first, query, [300, 300]);
  assert.equal(a.leaves.length, 2);
  assert.ok(a.height[0] <= 148 && a.height[1] >= 148);
  const b = lookupReliefCoreSourceCover(second, query, [300, 300]);
  assert.ok(b.height[0] <= 1148 && b.height[1] >= 1148);
  assert.notEqual(first.logicalSha256, second.logicalSha256);
});
test('outside, invalid and forged queries do not obtain clearance', () => {
  const snapshot = fixture(), cover = prepareReliefCoreSourceCover(snapshot, { maxNodes: 1 });
  assert.equal(lookupReliefCoreSourceCover(cover, coordinate(1, 16), [300, 300]).field, null);
  assert.throws(() => prepareReliefCoreSourceCover({ ...snapshot }));
  assert.throws(() => prepareReliefCoreSourceCover(snapshot, { maxNodes: 65536 }));
  assert.throws(() => lookupReliefCoreSourceCover({ ...cover }, coordinate(16, 16), [300, 300]));
  assert.throws(() => lookupReliefCoreSourceCover(cover, { x: new Array(2), y: [16, 16] }, [300, 300]));
  assert.throws(() => lookupReliefCoreSourceCover(cover, coordinate(16, 16), [NaN, 300]));
});
test('balanced source leaves export an exact regular grid without aliasing or implicit GPU ownership', () => {
  const cover = prepareReliefCoreSourceCover(fixture(), { maxNodes: 63 }), grid = exportReliefCoreSourceGrid(cover);
  assert.equal(grid.width, 8); assert.equal(grid.height, 4); assert.equal(grid.values.byteLength, 32 * 32);
  for (let i = 0; i < grid.values.length; i += 8) {
    const [x0, y0, x1, y1, lo, hi] = grid.values.subarray(i, i + 6);
    assert.ok(x0 < x1 && y0 < y1);
    for (const x of [x0, x1]) for (const y of [y0, y1]) assert.ok(lo <= 100 + x + 2 * y && hi >= 100 + x + 2 * y);
  }
  const first = grid.values[0]; grid.values.fill(NaN);
  assert.equal(exportReliefCoreSourceGrid(cover).values[0], first);
  assert.equal(grid.portableWgslCertificate, false);
  assert.throws(() => exportReliefCoreSourceGrid({ ...cover }));
  assert.throws(() => exportReliefCoreSourceGrid(prepareReliefCoreSourceCover(fixture(), { maxNodes: 5 })));
});
