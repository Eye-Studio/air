import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {}, Math, console });
for (const file of ['world', 'terrain/height-grid', 'terrain/runtime-patch', 'water/basin']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
}
const world = context.window.EngineWorld;
const T = context.window.EngineTerrainHeightGrid;
const R = context.window.EngineTerrainRuntimePatch;
const B = context.window.EngineWaterBasin;

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);
const near3 = (p, q, tol = 1e-8) => {
  near(p.x, q.x, tol);
  near(p.y, q.y, tol);
  near(p.z, q.z, tol);
};

function identityFrame(origin) {
  return {
    origin,
    east: { x: 1, y: 0, z: 0 },
    north: { x: 0, y: 1, z: 0 },
    up: { x: 0, y: 0, z: 1 },
  };
}

function smallBasin(extra = {}) {
  return B.createBasin({
    halfExtent: 32,
    spacing: 4,
    lakeRadius: 20,
    islandRadius: 6,
    maxDepth: 12,
    waterLevel: -1,
    groundHeight: 0,
    islandTop: 3,
    ...extra,
  });
}

function authoredFromBasin(basin, opts = {}) {
  const radius = opts.radius ?? 6371000;
  const origin = opts.origin ?? { x: 0, y: 0, z: radius };
  return R.createAuthored({
    body: opts.body ?? { center: { x: 0, y: 0, z: 0 }, radius, geodeticModel: 'sphere' },
    anchor: opts.anchor ?? { lat: 0, lon: 0, height: 0 },
    frame: opts.frame ?? identityFrame(origin),
    grid: {
      halfExtent: basin.descriptor.halfExtent,
      spacing: basin.descriptor.spacing,
      cells: basin.grid.cells,
    },
    mesh: {
      positions: basin.mesh.positions,
      indices: basin.mesh.indices,
      bounds: basin.mesh.bounds,
    },
  });
}

test('authored basin: shared queryLocal/queryWorld/intersectRay match mesh heights', () => {
  const basin = smallBasin();
  const runtime = authoredFromBasin(basin);
  assert.equal(runtime.verticalDatum.input, 'authored-local-meters');
  assert.equal(runtime.verticalDatum.application, 'authored-local-heightfield');
  assert.notEqual(runtime.verticalDatum.input, 'terrarium-orthometric-mixed');
  assert.equal(runtime.transform.axes.z, 'south');
  assert.equal(typeof runtime.localToWorld, 'function');
  assert.equal(typeof runtime.worldToLocal, 'function');

  for (const [x, z] of [[0, 0], [8, -4], [-20, 12], [32, 0], [0, -32]]) {
    const q = runtime.queryLocal(x, z);
    assert.ok(q);
    near(q.height, B.meshHeightAt(basin.mesh, basin.grid, x, z), 1e-12);
    near(q.height, basin.sampleHeight(x, z), 1e-12);
    near(Math.hypot(q.normal.x, q.normal.y, q.normal.z), 1, 1e-9);
  }
  assert.equal(runtime.queryLocal(32.01, 0), null);
  assert.equal(runtime.queryLocal(Number.NaN, 0), null);

  const bed = runtime.queryLocal(12, 0);
  assert.ok(bed.height < basin.descriptor.waterLevel);
  const local = { x: 12, y: bed.height, z: 0 };
  const w = runtime.localToWorld(local);
  const surface = runtime.queryWorld({
    x: w.x + runtime.frame.up.x * 40,
    y: w.y + runtime.frame.up.y * 40,
    z: w.z + runtime.frame.up.z * 40,
  });
  assert.ok(surface);
  near(surface.height, bed.height, 1e-9);
  near3(surface.point, w, 1e-8);

  const above = runtime.localToWorld({ x: 12, y: bed.height + 30, z: 0 });
  const down = {
    x: -runtime.frame.up.x,
    y: -runtime.frame.up.y,
    z: -runtime.frame.up.z,
  };
  const hit = runtime.intersectRay(above, down, 0, 80);
  assert.ok(hit);
  near(hit.t, 30, 2e-4);
  near(hit.localPoint.y, bed.height, 2e-4);
  assert.ok(hit.trianglesTested < runtime.mesh.triangleCount);
  assert.equal(runtime.intersectRay(runtime.localToWorld({ x: 200, y: 10, z: 0 }), down, 0, 50), null);
});

test('below-reference-sphere lake bed: authored heights stay below body radius', () => {
  const radius = 6371000;
  const basin = smallBasin({ maxDepth: 12, waterLevel: -1, groundHeight: 0 });
  const runtime = authoredFromBasin(basin, {
    radius,
    origin: { x: 0, y: 0, z: radius },
    body: { center: { x: 0, y: 0, z: 0 }, radius, geodeticModel: 'sphere' },
  });
  const lake = runtime.queryLocal(14, 0);
  assert.ok(lake.height < 0);
  const point = runtime.localToWorld({ x: 14, y: lake.height, z: 0 });
  const radial = Math.hypot(point.x, point.y, point.z);
  assert.ok(radial < radius - 0.5, `bed radius ${radial} should sit below sphere ${radius}`);
  const hit = runtime.intersectRay(
    runtime.localToWorld({ x: 14, y: 20, z: 0 }),
    { x: 0, y: 0, z: -1 },
    0,
    80
  );
  assert.ok(hit);
  near(hit.localPoint.y, lake.height, 2e-4);
});

test('authored f64 translation 1e12 preserves local queries and rays', () => {
  const basin = smallBasin();
  const origin = { x: 1e12, y: -2e12, z: 3e12 };
  const runtime = authoredFromBasin(basin, { origin, frame: identityFrame(origin) });
  const q = runtime.queryLocal(4, -8);
  assert.ok(q);
  near(q.height, basin.sampleHeight(4, -8), 1e-12);
  const local = { x: 4, y: q.height, z: -8 };
  const w = runtime.localToWorld(local);
  near3(runtime.worldToLocal(w), local, 1e-3);
  const hit = runtime.intersectRay(
    runtime.localToWorld({ x: 4, y: q.height + 25, z: -8 }),
    { x: 0, y: 0, z: -1 },
    0,
    80
  );
  assert.ok(hit);
  near(hit.t, 25, 1e-3);
});

test('polar authored anchor allowed; lon normalized; no Terrarium fabrication', () => {
  const basin = smallBasin();
  const polar = authoredFromBasin(basin, {
    anchor: { lat: 90, lon: 540.5, height: -3 },
    frame: {
      origin: { x: 0, y: 6371000, z: 0 },
      east: { x: 1, y: 0, z: 0 },
      north: { x: 0, y: 0, z: -1 },
      up: { x: 0, y: 1, z: 0 },
    },
  });
  near(polar.anchor.lat, 90);
  near(polar.anchor.lon, -179.5);
  near(polar.anchor.height, -3);
  assert.equal(polar.verticalDatum.input, R.AUTHORED_VERTICAL_DATUM.input);

  assert.throws(
    () => authoredFromBasin(basin, { anchor: { lat: 91, lon: 0, height: 0 } }),
    /latitude/
  );
});

test('malformed geometry and frames rejected; cooked Mercator rule unchanged', () => {
  const basin = smallBasin();
  const base = {
    body: { center: { x: 0, y: 0, z: 0 }, radius: 6371000, geodeticModel: 'sphere' },
    anchor: { lat: 10, lon: 20, height: 0 },
    frame: identityFrame({ x: 0, y: 0, z: 6371000 }),
    grid: {
      halfExtent: basin.descriptor.halfExtent,
      spacing: basin.descriptor.spacing,
      cells: basin.grid.cells,
    },
    mesh: {
      positions: new Float64Array(basin.mesh.positions),
      indices: new Uint32Array(basin.mesh.indices),
      bounds: {
        min: { ...basin.mesh.bounds.min },
        max: { ...basin.mesh.bounds.max },
      },
    },
  };

  const badIdx = new Uint32Array(base.mesh.indices);
  badIdx[0] = badIdx[1];
  assert.throws(
    () => R.createAuthored({ ...base, mesh: { ...base.mesh, indices: badIdx } }),
    /topology|winding/
  );

  const badPos = new Float64Array(base.mesh.positions);
  badPos[0] = Number.NaN;
  assert.throws(
    () => R.createAuthored({ ...base, mesh: { ...base.mesh, positions: badPos } }),
    /non-finite/
  );

  assert.throws(
    () => R.createAuthored({
      ...base,
      frame: {
        origin: { x: 0, y: 0, z: 0 },
        east: { x: 1, y: 0, z: 0 },
        north: { x: 1, y: 0, z: 0 },
        up: { x: 0, y: 0, z: 1 },
      },
    }),
    /orthonormal|right-handed|unit/
  );

  assert.throws(
    () => R.createAuthored({
      ...base,
      grid: { halfExtent: 32, spacing: 4, cells: 7 },
    }),
    /cells mismatch/
  );

  // Cooked load still rejects polar Mercator latitudes.
  const patch = T.createGeographicPatch({
    lat: 23,
    lon: 10,
    halfExtent: 64,
    spacing: 32,
    body: { center: { x: 0, y: -6371000, z: 0 }, radius: 6371000, geodeticModel: 'sphere' },
    world,
    sampleHeight: () => 50,
  });
  const encoded = T.encodeMeshBinary(patch.mesh);
  const manifest = {
    version: 1,
    axes: patch.frame.axes,
    verticalDatum: T.VERTICAL_DATUM,
    body: patch.descriptor.body,
    anchor: { lat: 86, lon: 10, height: patch.descriptor.anchorHeight },
    frame: {
      origin: patch.frame.origin,
      east: patch.frame.east,
      north: patch.frame.north,
      up: patch.frame.up,
    },
    bounds: patch.mesh.bounds,
    grid: {
      halfExtent: patch.descriptor.halfExtent,
      spacing: patch.descriptor.spacing,
      cells: patch.descriptor.cells,
      count: patch.grid.count,
    },
    mesh: {
      endian: 'little',
      vertexCount: patch.mesh.vertexCount,
      triangleCount: patch.mesh.triangleCount,
      positions: encoded.layout.positions,
      normals: encoded.layout.normals,
      indices: encoded.layout.indices,
    },
  };
  assert.throws(() => R.load(manifest, encoded.buffer), /Mercator|latitude/);
});

test('authored mesh arrays are copied; source mutation cannot stale runtime', () => {
  const basin = smallBasin();
  const positions = new Float64Array(basin.mesh.positions);
  const indices = new Uint32Array(basin.mesh.indices);
  const yBefore = positions[1];
  const runtime = R.createAuthored({
    body: { center: { x: 0, y: 0, z: 0 }, radius: 6371000, geodeticModel: 'sphere' },
    anchor: { lat: 0, lon: 0, height: 0 },
    frame: identityFrame({ x: 0, y: 0, z: 6371000 }),
    grid: {
      halfExtent: basin.descriptor.halfExtent,
      spacing: basin.descriptor.spacing,
      cells: basin.grid.cells,
    },
    mesh: { positions, indices, bounds: basin.mesh.bounds },
  });
  assert.notEqual(runtime.mesh.positions, positions);
  assert.notEqual(runtime.mesh.indices, indices);
  assert.equal(Object.prototype.toString.call(runtime.mesh.normals), '[object Float32Array]');
  assert.equal(runtime.mesh.normals.length, runtime.mesh.vertexCount * 3);

  const hCenter = runtime.queryLocal(0, 0).height;
  positions[1] = yBefore + 100;
  indices[0] = 0;
  indices[1] = 0;
  indices[2] = 0;
  near(runtime.mesh.positions[1], yBefore, 1e-12);
  near(runtime.queryLocal(0, 0).height, hCenter, 1e-12);
  assert.notEqual(runtime.mesh.indices[0] + runtime.mesh.indices[1] + runtime.mesh.indices[2], 0);
});
