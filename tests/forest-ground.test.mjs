import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createForestGround, createForestGroundSpec } from '../engine/game/forest-ground.mjs';

const scope = vm.createContext({ window: {} });
for (const name of ['world', 'terrain/runtime-patch'])
  vm.runInContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
const apis = scope.window, keys = ['x', 'y', 'z'];
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
function options(shift = 0) {
  const lat = 31 * Math.PI / 180, lon = 47 * Math.PI / 180;
  const up = { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon) };
  const east = { x: Math.cos(lon), y: 0, z: -Math.sin(lon) };
  const north = { x: -Math.sin(lat) * Math.sin(lon), y: Math.cos(lat), z: -Math.sin(lat) * Math.cos(lon) };
  const center = { x: shift, y: -shift, z: shift }, radius = 6371000;
  const origin = Object.fromEntries(keys.map(k => [k, center[k] + radius * up[k]]));
  return { apis, body: { center, radius, geodeticModel: 'sphere' }, anchor: { lat: 31, lon: 47, height: 0 },
    frame: { origin, east, north, up }, sceneSeed: 42 };
}
const ground = createForestGround(options());

test('authored physics and render share exact F64 heights, topology and injected options', () => {
  const opts = { sentinel: true }; let called = 0;
  const result = createForestGround({ ...options(), tuftCount: 0, apis: { EngineTerrainRuntimePatch: {
    createAuthored(spec, passed) { assert.equal(passed, opts); called++; return apis.EngineTerrainRuntimePatch.createAuthored(spec, passed); },
  } } }, opts);
  assert.equal(called, 1); assert.equal(result.groundMesh.positions, result.patch.mesh.positions);
  assert.equal(result.groundMesh.indices, result.patch.mesh.indices); assert.equal(result.groundMesh.normals, result.patch.mesh.normals);
  assert.equal(result.patch.mesh.triangleCount, 28800); assert.equal(result.groundMesh.positions.length / 3, 14641);
  assert.deepEqual(Float64Array.from(result.patch.mesh.positions), result.spec.mesh.positions);
  assert.deepEqual(Uint32Array.from(result.patch.mesh.indices), result.spec.mesh.indices);
  assert.equal(result.grassMesh.indices.length, 0);
  assert.equal(result.patch.verticalDatum.input, 'authored-local-meters');
});

test('ground and double-sided dry grass have finite geometry, matching winding and exact bounds', () => {
  assert.equal(ground.tufts.length, 2500); assert.equal(ground.grassMesh.indices.length / 3, 10000);
  assert.ok(ground.grassMesh.indices.length / 3 <= 12000);
  for (const mesh of [ground.groundMesh, ground.grassMesh]) {
    assert.equal(mesh.frontFace, 'ccw'); assert.equal(mesh.materials.length, 1);
    assert.equal(mesh.materials[0].textureURL, 'assets/forest/palette.svg');
    assert.ok([mesh.positions, mesh.normals, mesh.uvs].every(a => a.every(Number.isFinite)));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.positions.length; i++) {
      const k = i % 3; min[k] = Math.min(min[k], mesh.positions[i]); max[k] = Math.max(max[k], mesh.positions[i]);
    }
    assert.deepEqual(mesh.bounds, { min, max });
    for (let i = 0; i < mesh.uvs.length; i += 2) { assert.ok([.5 / 8, 1.5 / 8].includes(mesh.uvs[i])); assert.equal(mesh.uvs[i + 1], .5); }
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map(k => Array.from(mesh.positions.subarray(mesh.indices[i + k] * 3, mesh.indices[i + k] * 3 + 3)));
      const u = b.map((v, k) => v - a[k]), v = c.map((value, k) => value - a[k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n); assert.ok(length > 1e-9);
      if (mesh === ground.groundMesh) assert.ok(n[1] > 0);
      else {
        const offset = mesh.indices[i] * 3;
        assert.ok(n.reduce((s, value, k) => s + value / length * mesh.normals[offset + k], 0) > .999999);
      }
    }
  }
});

test('gradual spawn clearing, real undulation and base-sphere edge are authored into physics heights', () => {
  const { positions } = ground.patch.mesh, he = ground.patch.grid.halfExtent, r = ground.patch.body.radius;
  let peak = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.subarray(i, i + 3), r2 = x * x + z * z;
    const sphere = -r2 / (r + Math.sqrt(r * r - r2));
    if (Math.hypot(x, z) <= 4) assert.equal(y, 0);
    if (Math.abs(x) === he || Math.abs(z) === he) near(y, sphere, 1e-14);
    if (Math.hypot(x, z) >= 10) { peak = Math.max(peak, Math.abs(y - sphere)); assert.ok(Math.abs(y - sphere) <= .18); }
  }
  assert.ok(peak > .15 && peak <= .18);
  for (const tuft of ground.tufts) {
    assert.ok(Math.hypot(tuft.x, tuft.z) >= 5); assert.ok(tuft.height > 0 && tuft.height <= .34);
    for (const offset of [0, 6]) for (const vertex of [0, 2]) {
      const at = ground.grassMesh.indices[tuft.indexStart + offset + vertex] * 3;
      const [x, y, z] = ground.grassMesh.positions.subarray(at, at + 3);
      near(y, ground.patch.queryLocal(x, z).height, 2e-6);
    }
  }
  assert.equal(ground.sampleHeight(121, 0), null);
  near(ground.sampleHeight(17, 23), ground.patch.queryLocal(17, -23).height);
});

test('queryWorld and ray hits match rendered triangles on both diagonals at rotated and translated planet anchors', t => {
  let probes = 0;
  for (const shift of [0, 1e9]) {
    const result = shift ? createForestGround({ ...options(shift), tuftCount: 0 }) : ground;
    const { patch, groundMesh: mesh } = result;
    for (let j = 0; j < patch.grid.cells; j += 7) for (let i = 0; i < patch.grid.cells; i += 7) for (const side of [0, 1]) {
      const base = (j * patch.grid.cells + i) * 6 + side * 3;
      const triangle = [0, 1, 2].map(k => Array.from(mesh.positions.subarray(mesh.indices[base + k] * 3, mesh.indices[base + k] * 3 + 3)));
      const p = [0, 1, 2].map(k => triangle.reduce((sum, v, n) => sum + v[k] * [.2, .3, .5][n], 0));
      const world = patch.localToWorld({ x: p[0], y: p[1] + 2, z: p[2] }), query = patch.queryWorld(world);
      near(query.height, p[1], 2e-7); near(query.local.x, p[0], 3e-7); near(query.local.z, p[2], 3e-7);
      const hit = patch.intersectLocalRay({ x: p[0], y: p[1] + 2, z: p[2] }, { x: 0, y: -1, z: 0 }, 0, 4);
      near(hit.t, 2); near(hit.localPoint.y, p[1]);
      const expected = patch.localToWorld({ x: p[0], y: p[1], z: p[2] });
      for (const k of keys) near(query.point[k], expected[k], 4e-7);
      probes++;
    }
  }
  assert.equal(probes, 1296); t.diagnostic(`${probes} triangle-interior world queries and local ray hits`);
});

test('seeds reset deterministically, buffers are independent, inputs unchanged, invalid budgets reject', () => {
  const input = options(), before = JSON.stringify({ ...input, apis: null }), again = createForestGround(input);
  for (const name of ['groundMesh', 'grassMesh']) for (const key of ['positions', 'normals', 'indices', 'uvs'])
    assert.deepEqual(again[name][key], ground[name][key]);
  assert.equal(JSON.stringify({ ...input, apis: null }), before);
  again.groundMesh.positions[1] = 999; assert.notEqual(ground.groundMesh.positions[1], 999);
  const different = createForestGround({ ...options(), sceneSeed: 43, tuftCount: 0 });
  assert.notDeepEqual(different.groundMesh.positions, ground.groundMesh.positions);
  for (const patch of [{ sceneSeed: -1 }, { sceneSeed: 2 ** 32 }, { halfExtent: 0 }, { spacing: 0 },
    { tuftCount: 3001 }, { tuftCount: -1 }, { spacing: .1 }, { anchor: { lat: 31, lon: 47, height: 1 } }])
    assert.throws(() => createForestGround({ ...options(), ...patch }));
  assert.throws(() => createForestGround({ ...options(), apis: {} }));
  assert.throws(() => createForestGroundSpec({ ...options(), body: { center: { x: 0, y: 0, z: 0 }, radius: 1000 } }));
});
