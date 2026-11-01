import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePlanetSectorHeightBounds } from '../engine/terrain/planet-sector-height-bounds.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { cubePoint } from '../engine/geometry/cube-sphere.mjs';
const radius = 6371000;
const options = { radius, generation: 'source-height-test' };
function overview(width = 64, height = 32) {
  return decodeGlobalRelief(encodeGlobalRelief(width, height, Float32Array.from({ length: width * height }, (_, i) =>
    Math.fround(1500 * Math.sin((i % width) / width * 2 * Math.PI) + 300 * Math.cos(Math.floor(i / width) / height * Math.PI)))));
}
function fine(base, x = 71, y = 12, elevation = 4000) {
  const tiles = [0, 1, 2, 3].map(i => encodeReliefTile({ x: (x + i % 2) % 72, y: y + Math.floor(i / 2),
    values: new Float32Array(TILE_SIZE ** 2).fill(elevation), northPole: 0, southPole: 0 }));
  return createFineRelief(base, tiles, { x, y, radius });
}
function point(parent, longitude, elevation) {
  const data = new Float32Array(9 * 9).fill(elevation), bytes = new Uint8Array(data.byteLength), view = new DataView(bytes.buffer);
  data.forEach((v, i) => view.setFloat32(i * 4, v, true));
  const field = createPointHeightField(bytes, { width: 9, height: 9, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [longitude, 28.01], step: [.001, -.001] }, { blendCells: 2 });
  return createPointRelief(parent, field, { radius });
}
function checkSamples(field, index, cell, divisions = 8) {
  const range = index.query(cell), count = 2 ** cell.level;
  assert.ok(Object.isFrozen(range)); assert.equal(range.generation, options.generation); assert.equal(range.gpuAdmitted, false);
  for (let y = 0; y <= divisions; y++) for (let x = 0; x <= divisions; x++) {
    const p = cubePoint(cell.face, 2 * (cell.x + x / divisions) / count - 1, 2 * (cell.y + y / divisions) / count - 1);
    const lat = Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180 / Math.PI, lon = Math.atan2(p[0], p[2]) * 180 / Math.PI;
    const height = field.sampleHeight(lat, lon);
    assert.ok(height >= range.minimum && height <= range.maximum, JSON.stringify({ cell, lat, lon, height, range }));
  }
  return range;
}

test('global ERP source bounds cover cell interiors, seam and collapsed poles', () => {
  const field = overview(), index = preparePlanetSectorHeightBounds(field.gpuPacket(radius), options);
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    checkSamples(field, index, { face, level: 0, x: 0, y: 0 }, 24);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) checkSamples(field, index, { face, level: 2, x, y });
  }
  assert.ok(index.indexBytes < 16384);
});

test('fine-window blend and dateline coordinates include all active heights', () => {
  const field = fine(overview()), index = preparePlanetSectorHeightBounds(field.gpuPacket(radius), options);
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) checkSamples(field, index, { face, level: 3, x, y }, 6);
  }
  assert.ok(index.query({ face: 'nz', level: 0, x: 0, y: 0 }).fineIncluded);
  assert.equal(index.query({ face: 'pz', level: 0, x: 0, y: 0 }).fineIncluded, false);
});

test('v3/v4 retain actor/camera node ranges conservatively rather than omitting a point layer', () => {
  const parent = fine(overview()), actor = point(parent, 179.99, 6000), camera = point(parent, -179.99, -8000);
  for (const field of [actor, composePointReliefCamera(actor, camera, { radius })]) {
    const index = preparePlanetSectorHeightBounds(field.gpuPacket(radius), options);
    assert.equal(index.pointCount, field === actor ? 1 : 2);
    const away = checkSamples(field, index, { face: 'pz', level: 10, x: 512, y: 512 });
    assert.equal(away.pointScope, 'whole-source'); assert.ok(away.maximum >= 6000);
    if (field !== actor) assert.ok(away.minimum <= -8000);
    checkSamples(field, index, { face: 'nz', level: 3, x: 4, y: 5 }, 12);
  }
});

test('local global-grid bound excludes distant peaks while packet mutations cannot change prepared data', () => {
  const values = new Float32Array(512 * 256); values[100 * 512 + 100] = 9500;
  const field = decodeGlobalRelief(encodeGlobalRelief(512, 256, values)), packet = field.gpuPacket(radius);
  const index = preparePlanetSectorHeightBounds(packet, options);
  const cell = { face: 'pz', level: 12, x: 2048, y: 2048 };
  const before = index.query(cell);
  assert.ok(before.maximum < 1, 'not a whole-planet maximum');
  packet.fill(9999);
  assert.deepEqual(index.query(cell), before);
});

test('point schemas cannot bypass the ERP 2:1 dimension contract', () => {
  const base = overview(4, 2), actor = point(base, 0, 6000), camera = point(base, 1, 5000);
  for (const field of [actor, composePointReliefCamera(actor, camera, { radius })]) {
    const packet = field.gpuPacket(radius);
    packet[2] = 2; packet[3] = 4;
    assert.throws(() => preparePlanetSectorHeightBounds(packet, options), /ERP dimensions/);
  }
});

test('malformed, unsupported, shared and over-budget sources reject without publishing partial indexes', () => {
  const packet = overview().gpuPacket(radius);
  for (const bad of [Object.assign(packet.slice(), { 0: 2 }), Object.assign(packet.slice(), { 4: 10000 }),
    Object.assign(packet.slice(), { 16: NaN })]) assert.throws(() => preparePlanetSectorHeightBounds(bad, options));
  assert.throws(() => preparePlanetSectorHeightBounds(new Float32Array(new SharedArrayBuffer(packet.byteLength)), options));
  assert.throws(() => preparePlanetSectorHeightBounds(packet, { ...options, maxIndexBytes: 1 }));
  assert.throws(() => preparePlanetSectorHeightBounds(packet, { ...options, generation: '' }));
});
