import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

function loadBasin() {
  const context = vm.createContext({ window: {}, console, Math });
  vm.runInContext(readFileSync(join(root, 'engine/water/basin.js'), 'utf8'), context);
  return context.window.EngineWaterBasin;
}

test('default descriptor, integer grid budget, no RNG, local meters', () => {
  const B = loadBasin();
  assert.equal(B.DEFAULTS.groundHeight, 0);
  assert.equal(B.DEFAULTS.waterLevel, -1);
  assert.equal(B.DEFAULTS.lakeRadius, 210);
  assert.equal(B.DEFAULTS.maxDepth, 12);
  assert.equal(B.DEFAULTS.islandRadius, 32);
  assert.equal(B.DEFAULTS.islandTop, 3);
  assert.equal(B.DEFAULTS.halfExtent, 256);
  assert.equal(B.DEFAULTS.spacing, 2);
  const desc = B.createDescriptor();
  assert.equal(desc.islandCenter.x, 0);
  assert.equal(desc.islandCenter.z, 0);
  assert.equal(B.validateDescriptor(desc), true);
  assert.throws(() => B.createDescriptor({ halfExtent: Number.NaN }), /finite/);
  assert.throws(() => B.createDescriptor({ maxDepth: 1e300 }), /local-meter/);
  assert.throws(() => B.createDescriptor({ spacing: 3 }), /integer cell count/);
  assert.throws(() => B.createDescriptor({ halfExtent: 6_371_000 }), /halfExtent/);
  assert.throws(
    () => B.createDescriptor({
      frame: { origin: { x: 6_371_000, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } },
    }),
    /globe/
  );
  assert.throws(
    () => B.createDescriptor({
      frame: { origin: { x: 1, y: 0, z: 0 }, quaternion: { x: Number.POSITIVE_INFINITY, y: 0, z: 0, w: 1 } },
    }),
    /finite/
  );
});

test('depth shoreline island grid/sample/mesh agreement', () => {
  const B = loadBasin();
  const basin = B.createBasin();
  const { grid, mesh, descriptor: d } = basin;
  assert.throws(() => basin.sampleHeight(257, 0), /bounds/);
  assert.throws(() => basin.sampleWetDepth(0, -257), /bounds/);
  assert.throws(() => B.meshHeightAt(mesh, grid, Infinity, 0), /bounds/);
  assert.equal(grid.count, 257);
  assert.equal(grid.cells, 256);
  assert.equal(mesh.vertexCount, 257 * 257);
  assert.equal(mesh.triangleCount, 256 * 256 * 2);
  assert.equal(mesh.positions.length, mesh.vertexCount * 3);
  assert.ok(Math.abs(mesh.bounds.min.x + 256) < 1e-12);
  assert.ok(Math.abs(mesh.bounds.max.x - 256) < 1e-12);

  const iIsland = (0 - grid.minX) / grid.spacing;
  const iShore = (d.lakeRadius - grid.minX) / grid.spacing;
  const iIsleShore = (d.islandRadius - grid.minX) / grid.spacing;
  const j0 = (0 - grid.minZ) / grid.spacing;
  assert.equal(iIsland, 128);
  assert.equal(iShore, 233);
  assert.equal(iIsleShore, 144);
  assert.equal(j0, 128);

  const hIsland = B.heightAtIndex(grid, iIsland, j0);
  const hIsleShore = B.heightAtIndex(grid, iIsleShore, j0);
  const hLakeShore = B.heightAtIndex(grid, iShore, j0);
  const hGround = B.heightAtIndex(grid, grid.count - 1, j0);
  assert.equal(hIsland, d.islandTop);
  assert.equal(hIsleShore, d.waterLevel);
  assert.equal(hLakeShore, d.waterLevel);
  assert.equal(hGround, d.groundHeight);

  assert.equal(B.sampleHeight(grid, 0, 0), hIsland);
  assert.equal(B.sampleHeight(grid, 32, 0), hIsleShore);
  assert.equal(B.sampleHeight(grid, 210, 0), hLakeShore);
  assert.equal(B.sampleWetDepth(grid, 0, 0), 0);
  assert.equal(B.sampleWetDepth(grid, 32, 0), 0);
  assert.equal(B.sampleWetDepth(grid, 210, 0), 0);
  assert.equal(B.sampleWetDepth(grid, 256, 0), 0);

  const midX = (d.islandRadius + d.lakeRadius) * 0.5;
  const expectedBed = B.profileHeight(d, midX, 0);
  assert.equal(expectedBed, d.waterLevel - d.maxDepth);
  const sampledMid = B.sampleHeight(grid, midX, 0);
  const meshMid = B.meshHeightAt(mesh, grid, midX, 0);
  assert.equal(sampledMid, meshMid);
  assert.equal(B.sampleWetDepth(grid, midX, 0), d.waterLevel - sampledMid);
  assert.ok(B.sampleWetDepth(grid, midX, 0) > 0);
  assert.equal(B.wetDepthFromHeight(d, expectedBed), 12);

  for (let n = 0; n < grid.heights.length; n++) {
    const i = n % grid.count;
    const j = (n - i) / grid.count;
    const x = grid.minX + i * grid.spacing;
    const z = grid.minZ + j * grid.spacing;
    const h = grid.heights[n];
    assert.equal(mesh.positions[n * 3], x);
    assert.equal(mesh.positions[n * 3 + 1], h);
    assert.equal(mesh.positions[n * 3 + 2], z);
    assert.equal(B.sampleHeight(grid, x, z), h);
    assert.equal(B.meshHeightAt(mesh, grid, x, z), h);
    assert.ok(B.sampleWetDepth(grid, x, z) >= 0);
    assert.equal(B.sampleWetDepth(grid, x, z), B.wetDepthFromHeight(d, h));
  }

  const interior = [
    [1.25, -0.5],
    [32.5, 0.5],
    [121.25, 2],
    [210.5, -1.5],
    [240.25, 10],
  ];
  for (const [x, z] of interior) {
    const s = B.sampleHeight(grid, x, z);
    const m = B.meshHeightAt(mesh, grid, x, z);
    assert.equal(s, m);
  }

  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t];
    const b = mesh.indices[t + 1];
    const c = mesh.indices[t + 2];
    const ax = mesh.positions[a * 3];
    const ay = mesh.positions[a * 3 + 1];
    const az = mesh.positions[a * 3 + 2];
    const bx = mesh.positions[b * 3];
    const by = mesh.positions[b * 3 + 1];
    const bz = mesh.positions[b * 3 + 2];
    const cx = mesh.positions[c * 3];
    const cy = mesh.positions[c * 3 + 1];
    const cz = mesh.positions[c * 3 + 2];
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    assert.ok(ny > 0, `triangle ${t / 3} ny=${ny} n=(${nx},${ny},${nz})`);
  }

  assert.equal(basin.waterLevel, -1);
  assert.equal(basin.islandCenter.x, 0);
  assert.equal(basin.islandCenter.z, 0);
  assert.equal(Object.hasOwn(basin, 'body'), false);
  assert.equal(Object.hasOwn(mesh, 'shape'), false);
});
