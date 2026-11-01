import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';

const context = vm.createContext({ window: {}, Float32Array });
vm.runInContext(readFileSync(new URL('../engine/character/ray-lod.js', import.meta.url), 'utf8'), context);
const rayLod = context.window.EngineCharacterRayLod;
const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// Authored synthetic poses, not astronaut assets, skinning, or animation playback.
function fixture(triCount = 2305) {
  const positions = new Float32Array((triCount + 2) * 3);
  const uvs = new Float32Array((triCount + 2) * 2);
  const indices = new Uint32Array(triCount * 3);
  for (let v = 0; v < triCount + 2; v++) {
    positions.set([Math.sin(v * 0.37) * 0.8, v / triCount * 2 - 1, Math.cos(v * 0.19) * 0.4], v * 3);
    uvs.set([v / (triCount + 2), (v % 17) / 16], v * 2);
  }
  for (let t = 0; t < triCount; t++) indices.set([t, t + 1, t + 2], t * 3);
  return { positions, uvs, indices };
}

function buildRay(mesh, modelMatrix, screenPx = 100, renderOrigin = { x: 0, y: 0, z: 0 }) {
  return rayLod.build({ ...mesh, modelMatrix, screenPx, renderOrigin,
    heightM: 2, center: { x: modelMatrix[12], y: modelMatrix[13], z: modelMatrix[14] },
    up: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 }, forward: { x: 0, y: 0, z: -1 } });
}

function rootOf(packet) {
  // Mirror the binding-7 append ABI, including a nonzero root address.
  const base = rayLod.MAX_TRIS * 16 + 24 * 8;
  const storage = new Float32Array(base + packet.data.length);
  storage.set(packet.data, base);
  const z = -packet.nodeCount, w = base + packet.triangleOffset;
  const root = w - (-z) * 8;
  assert.equal(root, base);
  const lo = Array.from(storage.subarray(root, root + 3));
  const hi = Array.from(storage.subarray(root + 4, root + 7));
  for (let a = 0; a < 3; a++) assert.ok(Number.isFinite(lo[a]) && Number.isFinite(hi[a]) && lo[a] <= hi[a]);
  return { lo, hi };
}

function assertEnclosed(ray, root) {
  assert.ok(ray.triCount > 0 && ray.lod > 0, 'only actual mesh LODs are covered');
  for (let t = 0; t < ray.triCount; t++) {
    for (let p = 0; p < 9; p++) {
      const value = ray.data[t * 16 + p], a = p % 3;
      assert.ok(Number.isFinite(value) && value >= root.lo[a] && value <= root.hi[a],
        `triangle ${t} coordinate ${p}: ${value} outside [${root.lo[a]}, ${root.hi[a]}]`);
    }
  }
}

function assertSubsetProvenance(ray, packet, mesh, model) {
  const total = mesh.indices.length / 3;
  for (let t = 0; t < ray.triCount; t++) {
    const src = ray.triCount >= total ? t : Math.min(total - 1, Math.floor((t + 0.5) * total / ray.triCount));
    for (let corner = 0; corner < 3; corner++) {
      const vertex = mesh.indices[src * 3 + corner];
      for (let a = 0; a < 3; a++) {
        const p = vertex * 3;
        const expected = Math.fround(model[a] * mesh.positions[p]
          + model[4 + a] * mesh.positions[p + 1] + model[8 + a] * mesh.positions[p + 2] + model[12 + a]);
        assert.equal(ray.data[t * 16 + corner * 3 + a], expected, 'exact packed ray position');
        // The selected triangle really belongs to the full packet, not a proxy.
        assert.equal(ray.data[t * 16 + corner * 3 + a], packet.data[packet.triangleOffset + src * 16 + corner * 3 + a]);
      }
      for (let a = 0; a < 2; a++) {
        assert.equal(ray.data[t * 16 + 9 + corner * 2 + a], mesh.uvs[vertex * 2 + a]);
      }
    }
  }
}

for (const screenPx of [100, 200, 400]) {
  test(`CPU full root encloses exact mesh subset at screenPx=${screenPx} across mutable poses/transforms/rebases`, () => {
    const mesh = fixture();
    const rest = mesh.positions.slice();
    const packet = createCharacterShadowBvh(mesh.positions, mesh.indices);
    const origins = [{ x: 0, y: 0, z: 0 }, { x: 6378137, y: -12000000, z: 900000000 },
      { x: 6378145, y: -12000016, z: 900000032 }];
    for (let pose = 0; pose < 3; pose++) {
      for (let p = 0; p < rest.length; p += 3) {
        mesh.positions[p] = rest[p] + pose * Math.sin(p * 0.13) * 0.35;
        mesh.positions[p + 1] = rest[p + 1] + pose * Math.cos(p * 0.07) * 0.2;
        mesh.positions[p + 2] = rest[p + 2] - pose * rest[p + 1] * 0.3;
      }
      for (const origin of origins) {
        const model = identity();
        // Tilted/scaled basis with exactly representable coefficients.
        model.set([0, 0.5, 0, 0, -1.25, 0, 0, 0, 0, 0, 0.75, 0]);
        model[12] = 6378140.25 - origin.x;
        model[13] = -11999998.5 - origin.y;
        model[14] = 900000003.75 - origin.z;
        packet.refit(mesh.positions, mesh.uvs, model);
        const ray = buildRay(mesh, model, screenPx, origin);
        assert.equal(ray.triCount, Math.min(mesh.indices.length / 3, rayLod.selectLodMaxTris(screenPx)));
        assertSubsetProvenance(ray, packet, mesh, model);
        assertEnclosed(ray, rootOf(packet));
      }
    }
  });
}

test('single-leaf root retains actual padding around a planar triangle', () => {
  const mesh = fixture(1), model = identity();
  const packet = createCharacterShadowBvh(mesh.positions, mesh.indices).refit(mesh.positions, mesh.uvs, model);
  assert.equal(packet.nodeCount, 1);
  const root = rootOf(packet), ray = buildRay(mesh, model);
  assertEnclosed(ray, root);
  for (let a = 0; a < 3; a++) {
    const values = [ray.data[a], ray.data[3 + a], ray.data[6 + a]];
    assert.ok(root.lo[a] < Math.min(...values));
    assert.ok(root.hi[a] > Math.max(...values));
  }
});

test('stale pose or independently rebased root is not a valid enclosure', () => {
  const mesh = fixture(7), model = identity();
  const packet = createCharacterShadowBvh(mesh.positions, mesh.indices).refit(mesh.positions, mesh.uvs, model);
  const staleRoot = rootOf(packet);
  mesh.positions[0] = 20;
  assert.throws(() => assertEnclosed(buildRay(mesh, model), staleRoot), /outside/);
  packet.refit(mesh.positions, mesh.uvs, model);
  assertEnclosed(buildRay(mesh, model), rootOf(packet));
  model[12] = 128;
  assert.throws(() => assertEnclosed(buildRay(mesh, model), rootOf(packet)), /outside/);
  packet.refit(mesh.positions, mesh.uvs, model);
  assertEnclosed(buildRay(mesh, model), rootOf(packet));
});

test('CPU BVH owns topology while ray packer reads current caller indices', () => {
  const mesh = fixture(1);
  mesh.positions = new Float32Array([...mesh.positions, 100, 100, 100]);
  mesh.uvs = new Float32Array([...mesh.uvs, 0, 0]);
  const packet = createCharacterShadowBvh(mesh.positions, mesh.indices);
  mesh.indices[0] = 3;
  packet.refit(mesh.positions, mesh.uvs, identity());
  assert.throws(() => assertEnclosed(buildRay(mesh, identity()), rootOf(packet)), /outside/);
});

test('finite extreme cancellation obstructs universal CPU enclosure: different addition order', () => {
  const mesh = { positions: new Float32Array([-(2 ** 54), 1, 0, -(2 ** 54), 1, 0, -(2 ** 54), 1, 0]),
    uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]) };
  const model = identity();
  model[4] = 1;
  model[12] = 2 ** 54;
  const packet = createCharacterShadowBvh(mesh.positions, mesh.indices).refit(mesh.positions, mesh.uvs, model);
  const ray = buildRay(mesh, model);
  assert.equal(packet.data[packet.triangleOffset], 1, 'CPU refit adds translation first');
  assert.equal(ray.data[0], 0, 'ray packer adds translation last');
  assert.throws(() => assertEnclosed(ray, rootOf(packet)), /outside/);
});
