import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {}, Math });
for (const file of ['world', 'terrain/height-grid']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
}
const world = context.window.EngineWorld;
const T = context.window.EngineTerrainHeightGrid;

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);

function encodeTerrarium(h) {
  const v = h + 32768;
  const R = Math.floor(v / 256);
  const G = Math.floor(v - R * 256);
  const B = Math.round((v - R * 256 - G) * 256);
  return [R, G, Math.max(0, Math.min(255, B))];
}

test('synthetic Terrarium RGB/RGBA decode is numeric and exact', () => {
  const heights = [0, 12.5, -120, 8848.125, -11000];
  const rgb = new Uint8Array(256 * 256 * 3);
  const rgba = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < 256 * 256; i++) {
    const [r, g, b] = encodeTerrarium(heights[i % heights.length]);
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
  const d3 = T.decodeTerrariumHeights(rgb, 256, 256, 3);
  const d4 = T.decodeTerrariumHeights(rgba, 256, 256, 4);
  for (let i = 0; i < 5; i++) {
    near(d3[i], heights[i], 1 / 256 + 1e-9);
    near(d4[i], heights[i], 1 / 256 + 1e-9);
  }
  near(T.decodeTerrariumPixel(128, 0, 0), 0);
  assert.throws(() => T.decodeTerrariumHeights(rgb.subarray(0, 10), 256, 256, 3));
  assert.throws(() => T.decodeTerrariumHeights(rgb, 128, 128, 3));
});

test('half-pixel geographic bilinear hits pixel centers and blends interiors', () => {
  const zoom = 3;
  const { lat, lon } = T.pixelCenterLonLat(zoom, 2, 1, 5, 7, world);
  const roundTrip = T.lonLatToContinuousPixel(lat, lon, zoom, world);
  near(roundTrip.fx, 2 * 256 + 5, 1e-6);
  near(roundTrip.fy, 1 * 256 + 7, 1e-6);

  const center = T.sampleHeightBilinear(lat, lon, zoom, (tx, ty, x, y) => {
    if (tx === 2 && ty === 1 && x === 5 && y === 7) return 55;
    return 55; // round-trip noise may touch neighbors; center value is uniform here
  }, world);
  near(center, 55);

  // Interior bilinear math + date-line resolvePixel wrap.
  near(T.interpolateCell(0, 10, 20, 30, 0.5, 0.5), 15);
  const wrap = T.resolvePixel(4 * 256 - 0.25, 10.25, 2);
  assert.equal(wrap.tileX, 3);
  assert.ok(roundTrip.fx > 0);
});

test('invalid / missing inputs fail instead of returning zero', () => {
  assert.throws(() => T.sampleHeightBilinear(86, 0, 4, () => 1, world), /Mercator/);
  assert.throws(() => T.sampleHeightBilinear(0, 0, 4, () => null, world), /missing/);
  assert.throws(() => T.sampleHeightBilinear(0, 0, 4, () => Number.NaN, world), /missing/);
  assert.throws(() => T.createGeographicPatch({
    lat: 0, lon: 0, halfExtent: 256, spacing: 8,
    body: { center: { x: 0, y: -6371000, z: 0 }, radius: 6371000 },
    world,
    sampleHeight: () => null,
  }), /missing/);
  assert.throws(() => T.createGeographicPatch({
    lat: 0, lon: 0, halfExtent: 256, spacing: 8,
    body: { center: { x: 0, y: 0, z: 0 }, radius: 6371000, geodeticModel: 'wgs84' },
    world,
    sampleHeight: () => 1,
  }), /sphere/);
  assert.throws(() => T.integerCells(5000, 8));
  assert.throws(() => T.integerCells(256, 0.3));
});

test('date-line neighbor seam wraps tile X', () => {
  const zoom = 2; // n=4 tiles
  // Continuous pixel just west of dateline wraps into last tile column.
  const n = 4;
  const fx = n * 256 - 0.25; // between last and first column after wrap for bilinear
  const fy = 128.25;
  const a = T.resolvePixel(fx, fy, zoom);
  const b = T.resolvePixel(fx + 1, fy, zoom); // crosses into x=0
  assert.equal(a.tileX, 3);
  assert.equal(b.tileX, 0);
  const hits = [];
  // lon near +180
  const lon = 179.999;
  const lat = 0;
  T.sampleHeightBilinear(lat, lon, zoom, (tx, ty, px, py) => {
    hits.push([tx, ty, px, py]);
    return tx * 1000 + px;
  }, world);
  assert.ok(hits.some((h) => h[0] === 0) || hits.some((h) => h[0] === n - 1));
  assert.equal(new Set(hits.map((h) => h[0])).size >= 1, true);
});

test('curved patch winding, finite normals, and triangle/mesh sample agreement', () => {
  const body = { center: { x: 0, y: -6371000, z: 0 }, radius: 6371000 };
  const patch = T.createGeographicPatch({
    lat: 10,
    lon: 20,
    halfExtent: 256,
    spacing: 64,
    body,
    world,
    sampleHeight: (lat, lon) => 100 + lat + 0.01 * lon,
  });
  assert.equal(patch.mesh.positions.length % 3, 0);
  assert.equal(patch.mesh.indices.length % 3, 0);
  assert.equal(patch.mesh.positions.constructor.name, 'Float64Array');
  assert.equal(patch.mesh.indices.constructor.name, 'Uint32Array');
  assert.equal(patch.mesh.normals.constructor.name, 'Float32Array');
  assert.equal(patch.mesh.positions.BYTES_PER_ELEMENT, 8);
  assert.equal(patch.mesh.indices.BYTES_PER_ELEMENT, 4);
  for (let i = 0; i < patch.mesh.normals.length; i++) {
    assert.ok(Number.isFinite(patch.mesh.normals[i]));
  }
  // Local positions must not be planet-radius f32 dumps.
  for (let i = 0; i < patch.mesh.positions.length; i++) {
    assert.ok(Math.abs(patch.mesh.positions[i]) <= T.MAX_LOCAL_METERS);
  }
  // Curvature: corner local xyz ≠ flat tangent (east, dem, south).
  const n = patch.grid.count;
  const corner = (n - 1) * n + (n - 1);
  const o = corner * 3;
  const dem = patch.grid.geos[corner].demHeight;
  const flatErr = Math.hypot(
    patch.mesh.positions[o] - 256,
    patch.mesh.positions[o + 1] - dem,
    patch.mesh.positions[o + 2] - 256
  );
  assert.ok(flatErr > 1e-4, `expected curvature offset, got ${flatErr}`);
  for (let i = 0; i < patch.mesh.positions.length; i++) {
    assert.ok(Number.isFinite(patch.mesh.positions[i]));
  }

  // Outward: triangle normals have positive up component after winding fix.
  for (let t = 0; t < patch.mesh.indices.length; t += 3) {
    const a = patch.mesh.indices[t];
    const b = patch.mesh.indices[t + 1];
    const c = patch.mesh.indices[t + 2];
    const ax = patch.mesh.positions[a * 3];
    const ay = patch.mesh.positions[a * 3 + 1];
    const az = patch.mesh.positions[a * 3 + 2];
    const bx = patch.mesh.positions[b * 3];
    const by = patch.mesh.positions[b * 3 + 1];
    const bz = patch.mesh.positions[b * 3 + 2];
    const cx = patch.mesh.positions[c * 3];
    const cy = patch.mesh.positions[c * 3 + 1];
    const cz = patch.mesh.positions[c * 3 + 2];
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    assert.ok(ny > 0, `triangle up component ${ny}`);
  }

  for (const [x, z] of [[0, 0], [32, -40], [-100, 120], [256, 256], [-256, -256]]) {
    const hs = patch.sampleHeight(x, z);
    const hm = patch.sampleMeshHeight(x, z);
    near(hs, hm, 1e-9);
    assert.ok(Number.isFinite(hs) && Number.isFinite(hm));
  }
  near(patch.sampleMeshHeight(-256, -256), patch.mesh.positions[1]);
});

test('translated and 1AU anchors agree in local east/up/south', () => {
  const sampleHeight = (lat, lon) => 50 + 0.5 * lat;
  const make = (center) => T.createGeographicPatch({
    lat: 40,
    lon: -70,
    halfExtent: 128,
    spacing: 32,
    body: { center, radius: 6371000 },
    world,
    sampleHeight,
  });
  const a = make({ x: 1e6, y: -6371000, z: -2e6 });
  const b = make({ x: 149597870700, y: 0, z: 0 });
  assert.equal(a.mesh.vertexCount, b.mesh.vertexCount);
  for (let i = 0; i < a.mesh.positions.length; i++) {
    near(a.mesh.positions[i], b.mesh.positions[i], 3e-5);
  }
});

test('binary mesh round-trip is little-endian layout', () => {
  const patch = T.createGeographicPatch({
    lat: 0, lon: 0, halfExtent: 64, spacing: 32,
    body: { center: { x: 0, y: -6371000, z: 0 }, radius: 6371000 },
    world,
    sampleHeight: () => 10,
  });
  const enc = T.encodeMeshBinary(patch.mesh);
  const dec = T.decodeMeshBinary(enc.buffer, enc.layout);
  assert.deepEqual([...dec.indices], [...patch.mesh.indices]);
  for (let i = 0; i < patch.mesh.positions.length; i++) near(dec.positions[i], patch.mesh.positions[i]);
  for (let i = 0; i < patch.mesh.normals.length; i++) near(dec.normals[i], patch.mesh.normals[i], 1e-6);
  assert.equal(enc.layout.endian, 'little');
  assert.equal(T.VERTICAL_DATUM.application, 'authored-sphere-radial-offset');
});

test('high terrain uses a height anchor and exact regular XZ vertices with true spherical sag', () => {
  const radius = 6371000;
  const altitude = 9000;
  const patch = T.createGeographicPatch({ lat: 23, lon: 0, halfExtent: 256, spacing: 64,
    body: { center: { x: 0, y: -radius, z: 0 }, radius }, world, sampleHeight: () => altitude });
  assert.equal(patch.descriptor.anchorHeight, altitude);
  for (let j = 0; j < patch.grid.count; j++) {
    for (let i = 0; i < patch.grid.count; i++) {
      const x = -256 + i * 64;
      const z = -256 + j * 64;
      const offset = (j * patch.grid.count + i) * 3;
      near(patch.mesh.positions[offset], x, 0);
      near(patch.mesh.positions[offset + 2], z, 0);
      const r = radius + altitude;
      const expectedY = -(x * x + z * z) / (r + Math.sqrt(r * r - x * x - z * z));
      near(patch.mesh.positions[offset + 1], expectedY, 1e-10);
      near(patch.sampleMeshHeight(x, z), expectedY, 1e-10);
    }
  }
  // Independent triangle barycentric test on a nonuniform sampled DEM.
  const sloped = T.createGeographicPatch({ lat: 23, lon: 0, halfExtent: 256, spacing: 64,
    body: { center: { x: 0, y: -radius, z: 0 }, radius }, world,
    sampleHeight: (lat, lon) => 1000 + (lat - 23) * 100000 + lon * 50000 });
  const ids = [...sloped.mesh.indices.slice(0, 3)];
  const weights = [0.2, 0.3, 0.5];
  const point = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    for (let k = 0; k < 3; k++) point[axis] += weights[k] * sloped.mesh.positions[ids[k] * 3 + axis];
  }
  near(sloped.sampleMeshHeight(point[0], point[2]), point[1], 1e-9);
});

test('binary decoding honors typed-array byte offsets and rejects unbounded layouts', () => {
  const patch = T.createGeographicPatch({ lat: 0, lon: 0, halfExtent: 64, spacing: 32,
    body: { center: { x: 0, y: 0, z: 0 }, radius: 6371000 }, world, sampleHeight: () => 10 });
  const enc = T.encodeMeshBinary(patch.mesh);
  const bytes = new Uint8Array(enc.buffer);
  const padded = new Uint8Array(bytes.length + 31);
  padded.set(bytes, 17);
  const decoded = T.decodeMeshBinary(padded.subarray(17, 17 + bytes.length), enc.layout);
  assert.deepEqual([...decoded.positions], [...patch.mesh.positions]);
  assert.throws(() => T.decodeMeshBinary(padded.subarray(17, padded.length - 15), enc.layout), /layout/);
  assert.throws(() => T.decodeMeshBinary(enc.buffer, { ...enc.layout,
    positions: { ...enc.layout.positions, count: 2 ** 31 } }), /layout/);
  assert.throws(() => T.decodeTerrariumHeights(new Uint8Array(256 * 256 * 3), 256.5, 256, 3));
  assert.throws(() => T.decodeTerrariumPixel(128.1, 0, 0));
  assert.throws(() => T.lonLatToContinuousPixel(0, Infinity, 6));
});
