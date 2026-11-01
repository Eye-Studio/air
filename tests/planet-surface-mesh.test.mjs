import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createPlanetSurfaceCellMesh as create } from '../engine/terrain/planet-surface-mesh.mjs';

test('rejects packing-degenerate triangles without inventing a minimum planet radius',()=>{
  assert.throws(()=>create({cell:{face:'pz',level:0,x:0,y:0},radius:1e-300,cells:2,
    relief:{verticalCrs:3855,sampleHeight:()=>0},generation:'tiny'}),/degenerate packed/);
});

const cellSource = readFileSync(new URL('../engine/world/terrain-cell.js', import.meta.url), 'utf8');
assert.equal(cellSource.split('  window.EngineTerrainCell =').length, 2);
const context = { window: {} };
vm.runInNewContext(cellSource.replace('  window.EngineTerrainCell =',
  '  window.meshOracle = {cubeDirection,latLonFromDirection};\n  window.EngineTerrainCell ='), context);
const oracle = context.window.meshOracle, faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'], R = 6371000;
const relief = { verticalCrs: 3855, sampleHeight: (lat, lon) => 100 + lat * .1 + Math.cos(lon * Math.PI / 180) * 5 };
const options = patch => ({ cell: { face: 'pz', level: 3, x: 4, y: 3 }, radius: R, relief, generation: 'published-42', cells: 4, ...patch });
const xyz = (mesh, index) => ['x', 'y', 'z'].map((key, k) => mesh.anchor[key] + mesh.positions[index * 3 + k]);
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
function expected(cell, cells, i, j, radius = R, sample = relief.sampleHeight) {
  const denominator = 2 ** cell.level * cells;
  const cube = oracle.cubeDirection(cell.face, 2 * ((cell.x * cells + i) / denominator) - 1,
    2 * ((cell.y * cells + j) / denominator) - 1);
  const geo = oracle.latLonFromDirection(cube), h = sample(geo.lat, geo.lon), length = Math.hypot(cube.x, cube.y, cube.z);
  return { lat: geo.lat === 0 ? 0 : geo.lat, lon: geo.lon === 0 ? 0 : geo.lon, height: h,
    position: [cube.x, cube.y, cube.z].map(v => v === 0 ? 0 : (v / length) * (radius + h)) };
}
test('all six canonical faces: once-per-vertex exact sample coordinates, cell-center anchor and outward topology', () => {
  for (const face of faces) {
    const calls = [], opts = options({ cell: { face, level: 0, x: 0, y: 0 },
      relief: { verticalCrs: 3855, sampleHeight(lat, lon) { calls.push([lat, lon]); return relief.sampleHeight(lat, lon); } } });
    const mesh = create(opts), count = opts.cells + 1;
    assert.equal(calls.length, count * count); assert.equal(mesh.indices.length, opts.cells ** 2 * 6);
    for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) {
      const p = expected(opts.cell, opts.cells, i, j), index = j * count + i;
      assert.deepEqual(calls[index], [p.lat, p.lon]); assert.equal(mesh.heights[index], p.height);
      assert.ok(distance(xyz(mesh, index), p.position) <= mesh.maxPackingErrorMeters + 1e-8);
    }
    const center = expected(opts.cell, opts.cells, opts.cells / 2, opts.cells / 2);
    assert.deepEqual([mesh.anchor.x, mesh.anchor.y, mesh.anchor.z], center.position);
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [...mesh.indices.subarray(i, i + 3)].map(n => xyz(mesh, n));
      const u = b.map((v, k) => v - a[k]), v = c.map((n, k) => n - a[k]);
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      assert.ok(cross.reduce((sum, n, k) => sum + n * a[k], 0) > 0, face);
    }
    assert.deepEqual([...mesh.indices.slice(0, 6)], [0, 1, count, 1, count + 1, count]);
  }
});
test('adjacent dyadic edges and compatible parent/child subdivisions sample identically and reconstruct within packing tolerance', () => {
  for (const face of faces) for (const level of [3, 30]) {
    const x = 2 ** level - 2, y = 2 ** (level - 1);
    const a = create(options({ cell: { face, level, x, y } })), b = create(options({ cell: { face, level, x: x + 1, y } }));
    for (let j = 0; j <= 4; j++) {
      const ai = j * 5 + 4, bi = j * 5;
      assert.equal(a.heights[ai], b.heights[bi]);
      assert.ok(distance(xyz(a, ai), xyz(b, bi)) <= a.maxPackingErrorMeters + b.maxPackingErrorMeters + 1e-8);
      assert.deepEqual(expected(a.cell, 4, 4, j).position, expected(b.cell, 4, 0, j).position);
    }
  }
  const a = create(options({ cell: { face: 'pz', level: 2, x: 1, y: 1 }, cells: 8 }));
  const b = create(options({ cell: { face: 'pz', level: 3, x: 4, y: 2 }, cells: 4 }));
  for (let j = 0; j <= 4; j++) assert.deepEqual(expected(a.cell, 8, 8, j).position, expected(b.cell, 4, 0, j).position);
});
test('cross-face seams, dateline and exact poles use consistent canonical sample directions', () => {
  const seen = new Map(); let duplicates = 0, poles = 0, dateline = 0;
  for (const face of faces) {
    const cell = { face, level: 0, x: 0, y: 0 }, mesh = create(options({ cell }));
    for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
      const e = expected(cell, 4, i, j), key = e.position.join(',');
      if (Math.abs(e.lat) === 90) { poles++; assert.equal(e.lon, 0); }
      if (e.lon === -180) dateline++;
      if (seen.has(key)) {
        const old = seen.get(key); duplicates++;
        assert.equal(mesh.heights[j * 5 + i], old.mesh.heights[old.index]);
        assert.ok(distance(xyz(mesh, j * 5 + i), xyz(old.mesh, old.index)) <= mesh.maxPackingErrorMeters + old.mesh.maxPackingErrorMeters + 1e-8);
      } else seen.set(key, { mesh, index: j * 5 + i });
    }
  }
  assert.ok(duplicates > 40); assert.equal(poles, 2); assert.ok(dateline > 0);
});
test('local bounds include exact and packed coordinates; precision and anchor are independent of world translation', () => {
  const opts = options({ cell: { face: 'pz', level: 18, x: 131000, y: 131000 }, cells: 16 });
  const mesh = create(opts); let observedError = 0, absolutePackingError = 0;
  for (let j = 0; j <= 16; j++) for (let i = 0; i <= 16; i++) {
    const index = j * 17 + i, e = expected(opts.cell, 16, i, j), local = e.position.map((v, k) => v - [mesh.anchor.x, mesh.anchor.y, mesh.anchor.z][k]);
    observedError = Math.max(observedError, distance(local, [...mesh.positions.slice(index * 3, index * 3 + 3)]));
    absolutePackingError = Math.max(absolutePackingError, distance(e.position, e.position.map(Math.fround)));
    for (let k = 0; k < 3; k++) for (const value of [local[k], mesh.positions[index * 3 + k]]) {
      assert.ok(value >= mesh.bounds.min[['x', 'y', 'z'][k]] && value <= mesh.bounds.max[['x', 'y', 'z'][k]]);
    }
    const translated = xyz(mesh, index).map((v, k) => v + [1e12, -1e12, 1e12][k]);
    const renderOrigin = [mesh.anchor.x + 1e12, mesh.anchor.y - 1e12, mesh.anchor.z + 1e12];
    assert.ok(distance(translated.map((v, k) => v - renderOrigin[k]), [...mesh.positions.slice(index * 3, index * 3 + 3)]) < .001);
  }
  assert.equal(mesh.maxPackingErrorMeters, observedError); assert.ok(mesh.maxPackingErrorMeters < 1e-5);
  assert.ok(absolutePackingError > mesh.maxPackingErrorMeters * 100);
});
test('owned mutable payloads and immutable metadata; callback identity and cell snapshot cannot drift mid-build', () => {
  const opts = options(), originalCell = opts.cell;
  let calls = 0; const provider = { verticalCrs: 3855, sampleHeight() {
    assert.equal(this, provider); calls++; originalCell.face = 'nx'; provider.sampleHeight = () => { throw Error('replacement sampled'); }; return 7;
  } };
  const mesh = create({ ...opts, relief: provider });
  assert.equal(calls, 25); assert.equal(mesh.cell.face, 'pz'); assert.ok(mesh.heights.every(h => h === 7));
  for (const value of [mesh, mesh.cell, mesh.anchor, mesh.bounds, mesh.bounds.min, mesh.bounds.max]) assert.ok(Object.isFrozen(value));
  const other = create(options()); mesh.positions[0] = 0; mesh.heights[0] = -1; mesh.indices[0] = 99;
  assert.notEqual(other.positions[0], 0); assert.notEqual(other.heights[0], -1); assert.equal(other.indices[0], 0);
});
test('strict invalid shapes, callback values/radial domains and allocation limits reject; no global/IO dependency', () => {
  let calls = 0; const sample = { verticalCrs: 3855, sampleHeight() { calls++; return 0; } };
  for (const patch of [{ cell: null }, { cell: { face: 'bad', level: 0, x: 0, y: 0 } },
    { cell: { face: 'px', level: 31, x: 0, y: 0 } }, { cell: { face: 'px', level: 30, x: 2 ** 30, y: 0 } },
    { cell: { face: 'px', level: 1, x: .5, y: 0 } }, { radius: 0 }, { radius: Infinity },
    { cells: 1 }, { cells: 3 }, { cells: 512 }, { cells: NaN }, { generation: '' }, { generation: 1 },
    { relief: { verticalCrs: 4326, sampleHeight() { calls++; return 0; } } }]) {
    assert.throws(() => create({ ...options(), relief: sample, ...patch }));
  }
  assert.equal(calls, 0);
  for (const value of [NaN, Infinity, '0', null, -R, -R - 1, Number.MAX_VALUE]) {
    assert.throws(() => create(options({ relief: { verticalCrs: 3855, sampleHeight: () => value } })));
  }
  assert.throws(() => create(options({ relief: { verticalCrs: 3855, sampleHeight: async () => 0 } })), /synchronous/);
  assert.throws(() => create(options({ radius: 1e40, relief: sample, cell: { face: 'pz', level: 0, x: 0, y: 0 } })), /packing overflow/);
  const text = readFileSync(new URL('../engine/terrain/planet-surface-mesh.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /\b(?:window|document|fetch|process|require)\b/);
  assert.deepEqual([...text.matchAll(/from '([^']+)'/g)].map(match => match[1]), ['../geometry/cube-sphere.mjs']);
});
test('maximum cells budget is bounded and authored heights are not silently clamped/resampled', () => {
  let calls = 0;
  const mesh = create(options({ cells: 256, relief: { verticalCrs: 3855, sampleHeight() { calls++; return 15000; } } }));
  assert.equal(calls, 257 * 257); assert.equal(mesh.positions.length, 257 * 257 * 3);
  assert.equal(mesh.indices.length, 256 * 256 * 6); assert.ok(mesh.heights.every(h => h === 15000));
  assert.equal(mesh.positions.byteLength + mesh.indices.byteLength + mesh.heights.byteLength, 2893844);
  assert.ok([...Object.values(mesh.bounds.min), ...Object.values(mesh.bounds.max), mesh.maxPackingErrorMeters].every(Number.isFinite));
});
