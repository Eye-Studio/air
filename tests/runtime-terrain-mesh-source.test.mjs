import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRuntimeTerrainMeshSource } from '../rhi/runtime-terrain-mesh-source.mjs';
import { createBoundaryLockedGridLods } from '../engine/terrain/boundary-locked-lod.mjs';

const context = vm.createContext({ window: {}, Math, console });
for (const file of ['world', 'terrain/height-grid', 'terrain/runtime-patch', 'terrain/regional-stream'])
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
const R = context.window.EngineTerrainRuntimePatch;
const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

function fixture({ cells = 4, spacing = 2, minX = -4, minZ = -4 } = {}) {
  const count = cells + 1, positions = new Float64Array(count ** 2 * 3);
  const indices = new Uint32Array(cells ** 2 * 6);
  for (let z = 0; z < count; z++) for (let x = 0; x < count; x++)
    positions.set([minX + x * spacing, (x * x - z * 3 + (x * z) % 3) / 4,
      minZ + z * spacing], (z * count + x) * 3);
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) {
    const a = z * count + x, b = a + 1, c = a + count;
    indices.set([a, c, b, b, c, c + 1], (z * cells + x) * 6);
  }
  return {
    grid: { cells, spacing, count, halfExtent: cells * spacing / 2,
      minX, minZ, maxX: minX + cells * spacing, maxZ: minZ + cells * spacing },
    frame: { origin: { x: 0, y: 6371000, z: 0 },
      east: { x: .6, y: 0, z: -.8 }, up: { x: 0, y: 1, z: 0 },
      south: { x: .8, y: 0, z: .6 } },
    mesh: { positions, indices, vertexCount: count ** 2, triangleCount: 2 * cells ** 2 },
  };
}

function authored(mutate = () => {}) {
  const p = fixture();
  mutate(p);
  const ys = Array.from(p.mesh.positions).filter((_, i) => i % 3 === 1);
  return R.createAuthored({
    body: { center: { x: 0, y: 0, z: 0 }, radius: 6371000, geodeticModel: 'sphere' },
    anchor: { lat: 90, lon: 0, height: 0 }, grid: p.grid,
    frame: { ...p.frame, north: { x: -.8, y: 0, z: -.6 } },
    mesh: { ...p.mesh, bounds: {
      min: { x: -4, y: Math.min(...ys), z: -4 },
      max: { x: 4, y: Math.max(...ys), z: 4 },
    } },
  });
}

function packedLocal(packed, patch, index) {
  const p = Array.from(packed.positions.subarray(index * 3, index * 3 + 3));
  return ['east', 'up', 'south'].map(axis => {
    const v = patch.frame[axis];
    return p[0] * v.x + p[1] * v.y + p[2] * v.z;
  });
}

test('actual authored runtime: stride-1 packed triangles match queryWorld on both cell halves', () => {
  const patch = authored(), source = createRuntimeTerrainMeshSource(patch);
  assert.equal(source.source, patch);
  assert.deepEqual(source.renderOrigin, [0, 6371000, 0]);
  assert.deepEqual(source.levels.map(l => l.id), ['stride-1', 'stride-2', 'stride-4']);
  const packed = source.pack('stride-1');
  assert.equal(packed.sourceErrorMeters, 0);
  for (let triangle = 0; triangle < packed.indices.length / 3; triangle++) {
    const vertices = Array.from(packed.indices.subarray(triangle * 3, triangle * 3 + 3),
      index => packedLocal(packed, patch, index));
    const local = [0, 1, 2].map(k => vertices.reduce((sum, v) => sum + v[k], 0) / 3);
    const world = patch.localToWorld({ x: local[0], y: local[1] + 20, z: local[2] });
    const query = patch.queryWorld(world);
    assert.ok(query);
    near(query.height, local[1], 1e-6);
  }
});

test('nonzero asymmetric lattice offsets and rotated planetary frame survive packing/rebase', () => {
  const patch = fixture({ minX: 12, minZ: -20 });
  const source = createRuntimeTerrainMeshSource(patch), packed = source.pack('stride-1');
  for (let triangle = 0; triangle < packed.indices.length / 3; triangle++)
    for (let corner = 0; corner < 3; corner++) {
      const original = patch.mesh.indices[triangle * 3 + corner];
      const local = packedLocal(packed, patch, packed.indices[triangle * 3 + corner]);
      for (let k = 0; k < 3; k++) near(local[k], patch.mesh.positions[original * 3 + k], 2e-6);
    }
  const rebased = source.pack('stride-1', [8, 6371004, -16]);
  for (let i = 0; i < packed.positions.length; i++)
    near(rebased.positions[i], packed.positions[i] + [-8, -4, 16][i % 3], 2e-6);
});

test('snapshot owns heights/frame/grid; packing neither mutates physics nor exposes internal arrays', () => {
  const patch = authored(), beforePositions = patch.mesh.positions.slice(), beforeIndices = patch.mesh.indices.slice();
  const source = createRuntimeTerrainMeshSource(patch);
  const originals = source.levels.map(l => source.pack(l.id));
  assert.deepEqual(patch.mesh.positions, beforePositions);
  assert.deepEqual(patch.mesh.indices, beforeIndices);
  assert.ok(Object.isFrozen(source.renderOrigin));
  assert.throws(() => { source.renderOrigin[0] = 20; }, TypeError);
  patch.frame.origin.y = -100;
  patch.frame.east.x = -1;
  patch.frame.up.y = 0;
  patch.frame.south.z = 0;
  patch.grid.minX = 999;
  patch.grid.spacing = 100;
  patch.mesh.positions.fill(123);
  patch.mesh.indices.fill(0);
  for (let i = 0; i < source.levels.length; i++) {
    assert.deepEqual(source.pack(source.levels[i].id), originals[i]);
    originals[i].positions.fill(0);
    originals[i].indices.fill(0);
    assert.notDeepEqual(source.pack(source.levels[i].id), originals[i]);
  }
  assert.throws(() => source.pack('unknown'), /level ID/);
  for (const origin of [null, [0, 0], [0, 0, Infinity], { x: 0, y: 0, z: 0 }])
    assert.throws(() => source.pack('stride-1', origin), /renderOrigin/);
});

test('rejects nonfinite heights, coordinate drift, topology drift and malformed dimensions/frames', () => {
  const cases = [
    [p => { p.mesh.positions[1] = NaN; }, /f32/],
    [p => { p.mesh.positions[1] = Infinity; }, /f32/],
    [p => { p.mesh.positions[0] += 1e-12; }, /X\/Z/],
    [p => { p.mesh.positions[2] += 1e-12; }, /X\/Z/],
    [p => { [p.mesh.indices[1], p.mesh.indices[2]] = [p.mesh.indices[2], p.mesh.indices[1]]; }, /winding/],
    [p => { p.mesh.indices[3] = 0; }, /topology/],
    [p => { p.grid.count++; }, /dimensions/],
    [p => { p.grid.cells = 3; }, /dimensions/],
    [p => { p.grid.cells = 1024; }, /dimensions/],
    [p => { p.grid.spacing = 0; }, /dimensions/],
    [p => { p.grid.maxX++; }, /dimensions/],
    [p => { p.grid.halfExtent++; }, /dimensions/],
    [p => { p.grid.minX = -3; p.grid.maxX = 5; }, /integer cell origin/],
    [p => { p.mesh.vertexCount++; }, /dimensions/],
    [p => { p.mesh.triangleCount++; }, /dimensions/],
    [p => { p.mesh.positions = new Float32Array(p.mesh.positions); }, /typed arrays/],
    [p => { p.mesh.indices = new Uint16Array(p.mesh.indices); }, /typed arrays/],
    [p => { p.mesh.indices = p.mesh.indices.subarray(1); }, /dimensions/],
    [p => { p.frame.origin.x = NaN; }, /frame.origin/],
    [p => { p.frame.up.y = 2; }, /orthonormal/],
    [p => { p.frame.south.x *= -1; p.frame.south.z *= -1; }, /handedness/],
  ];
  for (const [mutate, message] of cases) {
    const patch = fixture();
    mutate(patch);
    assert.throws(() => createRuntimeTerrainMeshSource(patch), message);
  }
  assert.throws(() => createRuntimeTerrainMeshSource(null), /dimensions/);
});

test('runtime coordinate tolerance stays rejected; height conversion is explicit and budgeted', () => {
  const drifted = authored(p => { p.mesh.positions[0] += 1e-12; });
  assert.ok(drifted.queryLocal(0, 0));
  assert.throws(() => createRuntimeTerrainMeshSource(drifted), /exact source X\/Z/);
  const nonF32 = authored(p => { p.mesh.positions[4] = .1; });
  assert.ok(nonF32.queryLocal(0, 0));
  const source = createRuntimeTerrainMeshSource(nonF32);
  assert.equal(source.heightConversionErrorMeters, Math.abs(Math.fround(.1) - .1));
  assert.equal(nonF32.mesh.positions[4], .1);
  assert.throws(() => createRuntimeTerrainMeshSource(nonF32, { maxHeightErrorMeters: 0 }), /conversion error/);
});

test('measured height conversion is included in every LOD and packed source certificate', () => {
  const patch = authored(p => {
    for (let i = 1; i < p.mesh.positions.length; i += 3) p.mesh.positions[i] += .1;
  });
  const before = patch.mesh.positions.slice();
  const heights = Float32Array.from(Array.from(before).filter((_, i) => i % 3 === 1));
  const exactError = Math.max(...Array.from(heights, (h, i) => Math.abs(h - before[i * 3 + 1])));
  assert.ok(exactError > 0);
  const source = createRuntimeTerrainMeshSource(patch, { maxHeightErrorMeters: exactError });
  const base = createBoundaryLockedGridLods({ cells: 4, spacing: 2, heights });
  assert.equal(source.heightConversionErrorMeters, exactError);
  for (let i = 0; i < source.levels.length; i++) {
    const level = source.levels[i], packed = source.pack(level.id);
    assert.ok(level.errorMeters >= base.levels[i].errorMeters + exactError);
    assert.equal(packed.sourceErrorMeters, level.errorMeters);
    assert.ok(packed.errorMeters >= level.errorMeters * packed.linearErrorScale
      + packed.quantizationErrorMeters + packed.constructionErrorMeters);
  }
  assert.equal(source.levels[0].errorMeters, exactError);
  assert.deepEqual(patch.mesh.positions, before);
  assert.throws(() => createRuntimeTerrainMeshSource(patch,
    { maxHeightErrorMeters: exactError * (1 - Number.EPSILON) }), /conversion error/);
});

test('conversion budgets and finite f32 overflow are hard rejection boundaries', () => {
  for (const maxHeightErrorMeters of [-1, NaN, Infinity, -Infinity, '1', null])
    assert.throws(() => createRuntimeTerrainMeshSource(fixture(), { maxHeightErrorMeters }), /finite and nonnegative/);
  assert.equal(createRuntimeTerrainMeshSource(fixture(), { maxHeightErrorMeters: 0 }).heightConversionErrorMeters, 0);
  const patch = fixture();
  patch.mesh.positions[1] = 4096.0002;
  assert.throws(() => createRuntimeTerrainMeshSource(patch), /conversion error/);
  assert.ok(createRuntimeTerrainMeshSource(patch, { maxHeightErrorMeters: .001 }).heightConversionErrorMeters > 1e-4);
  patch.mesh.positions[1] = Number.MAX_VALUE;
  assert.throws(() => createRuntimeTerrainMeshSource(patch, { maxHeightErrorMeters: Number.MAX_VALUE }), /finite f64\/f32/);
});

test('real geographic runtime retains f64 physics and reports bounded conversion', () => {
  const h = context.window.EngineTerrainHeightGrid;
  const body = { radius: 6371000, center: { x: 1e12, y: 0, z: -1e12 } };
  const factory = h.createGeographicPatch({ body, world: context.window.EngineWorld,
    lat: 23, lon: 0, halfExtent: 64, spacing: 32, sampleHeight: () => 50.1 });
  const encoded = h.encodeMeshBinary(factory.mesh);
  const manifest = context.window.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h);
  const patch = R.load(manifest, encoded.buffer, { heightGrid: h });
  const before = patch.mesh.positions.slice();
  const error = Math.max(...Array.from(before).filter((_, i) => i % 3 === 1)
    .map(height => Math.abs(Math.fround(height) - height)));
  assert.ok(error > 0 && error <= 1e-4);
  const source = createRuntimeTerrainMeshSource(patch);
  assert.equal(source.heightConversionErrorMeters, error);
  assert.equal(source.pack('stride-1').sourceErrorMeters, error);
  assert.deepEqual(patch.mesh.positions, before);
  assert.throws(() => createRuntimeTerrainMeshSource(patch, { maxHeightErrorMeters: 0 }), /conversion error/);
});
