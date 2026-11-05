import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createTerrainHitPassFixture } from '../tools/terrain-hit-pass-fixture.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createRuntimeTerrainMeshSource } from '../rhi/runtime-terrain-mesh-source.mjs';
import { rayTriangleNearestSet } from '../tools/terrain-triangle-oracle.mjs';
import { createTerrainCanonicalCamera } from '../tools/terrain-canonical-camera.mjs';

const fixture = await createTerrainHitPassFixture();

test('fixture is detached JSON data from actual decoded geographic/runtime source', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)), fixture);
  const scope = vm.createContext({ window: {}, Math });
  for (const file of ['world', 'terrain/height-grid', 'terrain/runtime-patch', 'terrain/regional-stream']) {
    vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
  }
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  const h = scope.window.EngineTerrainHeightGrid;
  const factory = h.createGeographicPatch({ body: { radius: 6371000, center: { x: 0, y: 0, z: 0 } },
    world: scope.window.EngineWorld, lat: 23, lon: 0, halfExtent: 8, spacing: 2,
    verticalDatum: h.EGM2008_VERTICAL_DATUM, sampleHeight: (lat, lon) => relief.sampleHeight(lat, lon) });
  assert.deepEqual(fixture.patch.mesh.positions, Array.from(factory.mesh.positions));
  assert.deepEqual(fixture.patch.mesh.indices, Array.from(factory.mesh.indices));
  assert.equal(fixture.patch.anchor.height, relief.sampleHeight(23, 0));
  assert.equal(fixture.patch.mesh.vertexCount, 81);
  assert.equal(fixture.patch.mesh.triangleCount, 128);
  assert.equal(fixture.patch.grid.cells, 8);
  assert.ok(fixture.patch.mesh.positions.some(v => Math.fround(v) !== v), 'original f64 retained');
  // Sanity only: the shared adapter never supplies expected geometry.
  const restored = { ...fixture.patch, mesh: { ...fixture.patch.mesh,
    positions: Float64Array.from(fixture.patch.mesh.positions), indices: Uint32Array.from(fixture.patch.mesh.indices) } };
  const source = createRuntimeTerrainMeshSource(restored);
  assert.equal(source.source, restored);
  assert.deepEqual(source.renderOrigin, ['x', 'y', 'z'].map(a => fixture.patch.frame.origin[a]));
});

test('same patch supports one-metre camera motion and canonical full/right-eye inputs', async () => {
  const [a, b] = fixture.views;
  assert.equal(fixture.width, 32);
  assert.equal(fixture.height, 24);
  assert.equal(a.projectionOptions.view.width, 32);
  assert.equal(b.projectionOptions.view.width, 16);
  assert.equal(b.projectionOptions.view.eyeOffsetX, 16);
  const delta = a.projectionOptions.camera.position.map((v, i) => b.projectionOptions.camera.position[i] - v);
  assert.ok(Math.abs(Math.hypot(...delta) - 1) < 1e-9);
  assert.notDeepEqual(a.expected, b.expected);
  const canonical = await createTerrainCanonicalCamera();
  const phases = [[0, 0], ...[...canonical.wgsl.matchAll(/vec2f\((-?0\.25),\s*(-?0\.25)\)/g)]
    .map(m => [Number(m[1]), Number(m[2])])];
  assert.deepEqual(b.projectionOptions.coverageOffset, phases[2]);
  for (const [i, view] of fixture.views.entries()) {
    const p = view.projectionOptions;
    assert.deepEqual(view.cameraUniforms, Array.from(canonical.makeUniforms({ ...p.camera,
      width: p.view.width, height: 24, eyeOffsetX: p.view.eyeOffsetX, fovDegrees: 60, phase: i ? 2 : 0 })));
    assert.equal(view.cameraUniforms.length * 4, fixture.cameraByteLength);
    assert.equal(p.far, 100);
    assert.equal(view.expected.length, 768);
    const active = view.expected.filter((_, pixel) => pixel % 32 >= p.view.eyeOffsetX);
    assert.ok(active.some(Boolean));
    assert.ok(active.some(v => v === null));
    for (let y = 0; y < 24; y++) for (let x = 0; x < p.view.eyeOffsetX; x++)
      assert.equal(view.expected[y * 32 + x], null);
  }
  assert.match(fixture.wgsl, /fn terrainIntersectTriangle\(/);
  assert.match(fixture.wgsl, /terrainView.cameraOffset.xyz/);
  assert.equal(fixture.distanceAllowanceMeters, 1e-4);
  assert.equal(fixture.normalAllowance, 2e-4);
});

test('oracle agrees with independent original-f64 transform and rejects a geometry mutation', () => {
  const { patch } = fixture;
  let mutationWitnesses = 0;
  for (const view of fixture.views) {
    const p = view.projectionOptions, c = p.camera, frame = patch.frame;
    const positions = patch.mesh.positions.map((_, i) => {
      const base = i - i % 3, axis = ['x', 'y', 'z'][i % 3];
      return frame.origin[axis] - c.position[i % 3]
        + ['east', 'up', 'south'].reduce((sum, name, k) => sum + frame[name][axis] * patch.mesh.positions[base + k], 0);
    });
    const mesh = { positions, indices: patch.mesh.indices };
    const mutated = { ...mesh, positions: positions.map((v, i) => v + frame.up[['x', 'y', 'z'][i % 3]]) };
    for (let pixel = 0; pixel < 768; pixel += 7) {
      const x = pixel % 32, y = Math.floor(pixel / 32);
      if (x < p.view.eyeOffsetX) continue;
      const horizontal = (x - p.view.eyeOffsetX + .5 - p.view.width / 2 + p.coverageOffset[0]) / 24;
      const vertical = -(y + .5 - 12 + p.coverageOffset[1]) / 24;
      const raw = c.forward.map((f, k) => f + Math.tan(p.fovDegrees * Math.PI / 360)
        * (horizontal * c.right[k] + vertical * c.up[k]));
      const ray = raw.map(v => v / Math.hypot(...raw));
      const speed = ray.reduce((sum, v, k) => sum + v * c.forward[k], 0);
      const interval = { minT: p.near / speed, maxT: p.far / speed };
      const hits = rayTriangleNearestSet(mesh, [0, 0, 0], ray, interval);
      const expected = view.expected[pixel];
      assert.equal(hits.length, expected?.length ?? 0);
      for (let i = 0; i < hits.length; i++) {
        assert.ok(Math.abs(hits[i].t - expected[i].t) < 1e-10);
        assert.ok(Math.hypot(...hits[i].normal.map((n, k) => n - expected[i].normal[k])) < 1e-10);
        assert.ok(Math.abs(Math.hypot(...expected[i].normal) - 1) < 1e-12);
        assert.ok(expected[i].t > 0 && Number.isFinite(expected[i].t));
      }
      const changed = rayTriangleNearestSet(mutated, [0, 0, 0], ray, interval);
      if (hits.length && (!changed.length || Math.abs(changed[0].t - hits[0].t) > 1e-4)) mutationWitnesses++;
    }
  }
  assert.ok(mutationWitnesses > 20, 'one-metre height mutation must not pass the oracle');
});
