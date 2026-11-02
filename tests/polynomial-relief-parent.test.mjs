import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePolynomialReliefParent as prepare } from '../engine/terrain/polynomial-relief-parent.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE, TILE_CELLS } from '../engine/terrain/relief-tile.mjs';
import { snapshotMeshReliefSource as snapshot } from '../engine/terrain/relief-mesh-source.mjs';
import { evaluateBernsteinPatch } from '../engine/terrain/bernstein-patch.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';

const radius = 6371000;
const base = decodeGlobalRelief(encodeGlobalRelief(8, 4,
  Float32Array.from({ length: 32 }, (_, i) => 30 * (i % 8) - 17 * Math.floor(i / 8) + i % 3)));
const tiles = [0, 1, 2, 3].map(tile => encodeReliefTile({ x: (71 + tile % 2) % 72,
  y: 12 + Math.floor(tile / 2), northPole: 0, southPole: 0,
  values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, i) => {
    const x = i % TILE_SIZE + tile % 2 * TILE_CELLS;
    const y = Math.floor(i / TILE_SIZE) + Math.floor(tile / 2) * TILE_CELLS;
    return 300 + x * .125 - y * .25 + (x % 7) * (y % 11) * .0625;
  }) }));
const fine = createFineRelief(base, tiles, { x: 71, y: 12, radius });
const make = (field = fine, options = {}) => prepare({ snapshot: snapshot(field, { radius }), generation: 'terrain:7', radius, ...options });
function close(a, b, message) { assert.ok(Math.abs(a - b) < 2e-8, `${message}: ${a} != ${b}`); }
function checkFragment(parent, field, rect) {
  const p = parent.patch(rect);
  assert.ok(Object.isFrozen(p));
  for (const x of [0, .13, .5, .89, 1]) for (const y of [0, .23, .5, .91, 1]) {
    const lon = rect.west + (rect.east - rect.west) * x;
    const lat = rect.north + (rect.south - rect.north) * y;
    close(evaluateBernsteinPatch(p, x, y), field.sampleHeight(lat, lon), `${lat},${lon}`);
    assert.equal(parent.sampleHeight(lat, lon), field.sampleHeight(lat, lon));
  }
  return p;
}
function checkPartition(parent, field, rect) {
  const { longitude, latitude } = parent.getKnots(rect);
  for (let x = 1; x < longitude.length; x++) for (let y = 1; y < latitude.length; y++)
    checkFragment(parent, field, { west: longitude[x - 1], east: longitude[x], south: latitude[y - 1], north: latitude[y] });
}

test('global ERP centers, longitude seam and both bilinear polar caps', () => {
  const p = make(base);
  for (const rect of [
    { west: -159, east: -154, south: 20, north: 25 },
    { west: 179, east: 181, south: -1, north: 1 },
    { west: 539, east: 540, south: 82, north: 85 },
    { west: -540, east: -538, south: -85, north: -82 },
    { west: 0, east: 1, south: 66, north: 69 },
  ]) checkPartition(p, base, rect);
  assert.deepEqual(p.getKnots({ west: -159, east: -154, south: 20, north: 25 }),
    { longitude: [-159, -157.5, -154], latitude: [20, 22.5, 25] });
  assert.deepEqual(p.getKnots({ west: 0, east: 1, south: 66, north: 69 }).latitude, [66, 67.5, 69]);
});

test('fine pure grid and exact fade fragments match canonical scalar sampler, including repeated wraps', () => {
  const p = make();
  for (const shift of [-360, 0, 360]) for (const [east, south] of [
    [0, 0], [.49, .49], [9.49, .49], [.49, 9.49], [9.49, 9.49],
    [4.99, 4.99], [-.01, 4], [9.99, 4], [4, -.01], [4, 9.99],
  ]) {
    const west = 175 + shift + east;
    if (west + .03 > 540) continue;
    checkPartition(p, fine, { west, east: west + .03, south: 30 - south - .03, north: 30 - south });
  }
  const plateau = checkFragment(p, fine, { west: 180.001, east: 180.005, south: 24.995, north: 24.999 });
  assert.equal(plateau.degreeX, 1); assert.equal(plateau.degreeY, 1);
});

test('all source centers and fade boundaries are sorted, exact-deduplicated and immutable', () => {
  const p = make(), rect = { west: 175, east: 180, south: 20, north: 30 };
  const knots = p.getKnots(rect);
  assert.ok(Object.isFrozen(p)); assert.equal(p.generation, 'terrain:7'); assert.equal(p.radius, radius);
  assert.ok(Object.isFrozen(knots));
  for (const [axis, lo, hi] of [['longitude', 175, 180], ['latitude', 20, 30]]) {
    const a = knots[axis];
    assert.ok(Object.isFrozen(a)); assert.equal(a[0], lo); assert.equal(a.at(-1), hi);
    assert.equal(new Set(a).size, a.length);
    for (let i = 1; i < a.length; i++) assert.ok(a[i] > a[i - 1]);
  }
  for (const v of [175, 175.5, 180]) assert.ok(knots.longitude.includes(v));
  for (const v of [20, 20.5, 22.5, 29.5, 30]) assert.ok(knots.latitude.includes(v));
  for (let i = 0; i < 602; i++) {
    const lon = 175 + (i - .5) / 60, lat = 30 - (i - .5) / 60;
    if (lon >= 175 && lon <= 180) assert.ok(knots.longitude.includes(lon));
    if (lat >= 20 && lat <= 30) assert.ok(knots.latitude.includes(lat));
  }
  const right = p.getKnots({ west: 180, east: 185, south: 20, north: 30 });
  assert.ok(right.longitude.includes(184.5)); assert.ok(right.longitude.includes(185));
  assert.throws(() => p.patch(rect), /internal knot/);
  assert.throws(() => p.patch({ west: 0, east: 1, south: 22, north: 23 }), /internal knot/);
  assert.throws(() => knots.longitude.push(181), TypeError);
});

test('preparation owns source bytes and fine packet independently of caller mutation', () => {
  const saved = snapshot(fine, { radius });
  const p = prepare({ snapshot: saved, generation: 'terrain:0' });
  saved.source.tiles.forEach(bytes => bytes.fill(0)); saved.source.base.bytes.fill(0);
  saved.radius = 1; saved.source.x = 0;
  assert.equal(p.radius, radius);
  checkPartition(p, fine, { west: 175.49, east: 175.52, south: 29.48, north: 29.51 });
});

test('unsupported source roots and nested fine sources reject explicitly', () => {
  const s = snapshot(base, { radius });
  const interests = { kind: 'interests', overview: s.source, primary: s.source, camera: s.source, radius };
  assert.throws(() => prepare({ snapshot: { ...s, source: interests }, generation: 'terrain:1' }), /Unsupported polynomial parent/);
  const nested = createFineRelief(fine, tiles, { x: 71, y: 12, radius });
  assert.throws(() => make(nested), /Unsupported polynomial parent/);
  const field = lon => createPointHeightField(new Uint8Array(9 * 9 * 4), {
    width: 9, height: 9, grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326,
    verticalCrs: 3855, units: 'metres', origin: [lon, 28], step: [.001, -.001],
  }, { blendCells: 2 });
  const actor = createPointRelief(base, field(175), { radius });
  const camera = createPointRelief(base, field(176), { radius });
  assert.throws(() => make(actor), /Unsupported polynomial parent/);
  assert.throws(() => make(composePointReliefCamera(actor, camera, { radius })), /Unsupported polynomial parent/);
  for (const kind of ['point', 'point-camera', 'camera']) {
    assert.throws(() => prepare({ snapshot: { ...s, source: { kind } }, generation: 'terrain:1' }));
  }
});

test('canonical validation, query bounds and combined knot budget fail closed', () => {
  const s = snapshot(base, { radius }), p = make();
  for (const generation of [undefined, null, 0, 7, -1, NaN, 1.5, '', 'x'.repeat(1025),
    'a\u0000b', 'a\nb', 'a\tb', 'a\u001fb', 'a\u007fb', 'a\u0085b', 'a\u009fb'])
    assert.throws(() => make(base, { generation }), /generation/);
  for (const generation of ['1', 'terrain:7', 'x'.repeat(1024)]) assert.equal(make(base, { generation }).generation, generation);
  for (const maxKnots of [0, 3, 8193, Infinity, '8']) assert.throws(() => make(base, { maxKnots }), /maxKnots/);
  assert.throws(() => make(base, { radius: radius + 1 }), /radius/);
  assert.throws(() => prepare({ snapshot: { ...s, schema: 2 }, generation: 'terrain:1' }), /identity/);
  let read = false;
  assert.throws(() => prepare({ snapshot: { ...s, get source() { read = true; return s.source; } }, generation: 'terrain:1' }));
  assert.equal(read, false);
  const good = { west: 0, east: 1, south: 0, north: 1 };
  for (const change of [{ east: 0 }, { east: 5.01 }, { west: -541 }, { east: 541 },
    { south: -85.01 }, { north: 85.01 }, { north: 0 }, { west: NaN }, { east: '1' }]) {
    assert.throws(() => p.getKnots({ ...good, ...change }));
    assert.throws(() => p.patch({ ...good, ...change }));
  }
  const bounded = make(fine, { maxKnots: 4 });
  assert.throws(() => bounded.getKnots({ west: 175, east: 180, south: 20, north: 30 }), /knot budget/);
  assert.equal(bounded.getKnots(good).longitude.length, 2);
  const count = p.getKnots({ west: 175, east: 180, south: -85, north: 85 });
  assert.ok(count.longitude.length + count.latitude.length < 1000);
});
