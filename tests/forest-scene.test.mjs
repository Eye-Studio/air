import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';

const scope = { window: {}, Math: Object.assign(Object.create(Math), { random() { throw Error('Unseeded forest randomness'); } }) };
for (const name of ['world', 'scene']) vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
const apis = scope.window;
const defaults = { apis, maxSpheres: 32, playerIndex: 0, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
  normalize3: apis.EngineWorld.normalize3, playerCollisionRadius: .36, playerGroundOffset: .89, sceneSeed: 42 };
const scene = createForestScene(defaults), { forest } = scene, { mesh } = forest;
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const point = index => Array.from(mesh.positions.subarray(index * 3, index * 3 + 3));
const plain = value => JSON.parse(JSON.stringify(value));

test('forest owns one player, no house/ring, 624 actual trees and bounded single-material geometry', () => {
  assert.equal(scene.sceneMode, 'forest'); assert.equal(scene.orbitalRing, null);
  assert.equal(scene.spheres.length, 1); assert.equal(scene.spheres[0], scene.playerSphere);
  assert.equal(forest.trees.length, 624); assert.equal(scene.sceneObjects.length, 624);
  assert.equal(mesh.indices.length / 3, 46176); assert.ok(mesh.positions.length / 3 < 150000);
  assert.equal(mesh.positions.length, mesh.normals.length); assert.equal(mesh.uvs.length, mesh.positions.length / 3 * 2);
  assert.ok([mesh.positions, mesh.normals, mesh.uvs].every(a => a.every(Number.isFinite)));
  assert.ok(mesh.indices.every(i => i < mesh.positions.length / 3));
  assert.ok([mesh.positions, mesh.normals, mesh.uvs, mesh.indices].reduce((n, a) => n + a.byteLength, 0) < 6 * 1024 ** 2);
  assert.equal(mesh.materials.length, 1); assert.deepEqual(mesh.groups, [{ start: 0, count: mesh.indices.length, materialIndex: 0 }]);
  assert.equal(mesh.frontFace, 'ccw'); assert.equal(forest.textureURL, 'assets/forest/palette.svg');
  assert.equal((readFileSync(new URL('../assets/forest/palette.svg', import.meta.url), 'utf8').match(/<rect /g) ?? []).length, 8);
  for (let i = 0; i < mesh.uvs.length; i += 2) { assert.equal(mesh.uvs[i + 1], .5); assert.ok(Number.isInteger(mesh.uvs[i] * 8 - .5)); }
  assert.ok(mesh.bounds.min.every((x, i) => x < mesh.bounds.max[i]));
});

test('every flat face has outward CCW winding, including both trunk caps and all three cone bases', () => {
  for (const tree of forest.trees) {
    assert.equal(tree.parts.length, 4); assert.ok(tree.height >= 10 && tree.height <= 18);
    for (const part of tree.parts) {
      const center = [0, 0, 0];
      for (let j = part.start; j < part.start + part.count; j++) point(mesh.indices[j]).forEach((v, i) => { center[i] += v / part.count; });
      for (let j = part.start; j < part.start + part.count; j += 3) {
        const [a, b, c] = [0, 1, 2].map(k => point(mesh.indices[j + k])), u = sub(b, a), v = sub(c, a);
        const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...cross);
        const normal = Array.from(mesh.normals.subarray(mesh.indices[j] * 3, mesh.indices[j] * 3 + 3));
        assert.ok(length > 1e-8); assert.ok(dot(cross.map(x => x / length), normal) > .999999);
        const centroid = a.map((x, i) => (x + b[i] + c[i]) / 3);
        assert.ok(dot(normal, sub(centroid, center)) > 0, part.kind);
        for (const k of [1, 2]) assert.deepEqual(mesh.normals.subarray(mesh.indices[j + k] * 3, mesh.indices[j + k] * 3 + 3), Float32Array.from(normal));
      }
    }
  }
});

test('spawn clearing and full static world colliders match curved surface placement, not flat Y assumptions', () => {
  const small = createForestScene({ ...defaults, bodyCenter: { x: 1e9, y: -2e9, z: 3e9 }, bodyRadius: 1000 });
  let curved = false;
  for (let i = 0; i < small.forest.trees.length; i++) {
    const tree = small.forest.trees[i], collider = small.sceneObjects[i];
    assert.equal(collider.renderable, false); assert.equal(collider.type, 'box'); assert.equal(collider.static, true);
    assert.deepEqual(plain(collider.center), plain(small.localSurfacePoint(tree.east, tree.trunkHeight / 2, tree.north)));
    assert.equal(collider.half.y, tree.trunkHeight / 2); assert.equal(collider.half.x, tree.radius);
    const base = small.localSurfacePoint(tree.east, 0, tree.north), delta = sub([base.x, base.y, base.z], Object.values(small.forest.anchor));
    const local = small.forest.axes.map(a => dot(delta, a)); curved ||= local[1] < -1;
    const spawn = small.localSurfacePoint(0, 0, 0);
    const distance = Math.hypot(base.x - spawn.x, base.y - spawn.y, base.z - spawn.z);
    assert.ok(distance - Math.SQRT2 * tree.radius > 3);
    const trunkFirst = small.forest.mesh.indices[tree.indexStart], p = Array.from(small.forest.mesh.positions.subarray(trunkFirst * 3, trunkFirst * 3 + 3));
    assert.ok(Math.hypot(...sub(p, local)) <= tree.radius + 1e-4);
  }
  assert.equal(curved, true);
  assert.deepEqual(small.forest.fog.radii, [250, 40, 250]);
  const expected = Object.values(small.forest.anchor).map((x, i) => x + small.forest.axes[1][i] * 20);
  assert.deepEqual(small.forest.fog.center, expected);
});

test('seeds are deterministic, inputs are not mutated and returned vertex buffers do not alias another scene', () => {
  const before = JSON.stringify(defaults.bodyCenter), repeat = createForestScene(defaults), different = createForestScene({ ...defaults, sceneSeed: 43 });
  for (const key of ['positions', 'normals', 'uvs', 'indices']) assert.deepEqual(repeat.forest.mesh[key], mesh[key]);
  assert.notDeepEqual(different.forest.mesh.positions, mesh.positions);
  repeat.forest.mesh.positions[0] = 12345; assert.notEqual(mesh.positions[0], 12345);
  assert.equal(JSON.stringify(defaults.bodyCenter), before);
  for (const patch of [{ playerIndex: 1 }, { maxSpheres: 0 }, { sceneSeed: -1 }, { sceneSeed: 2 ** 32 },
    { bodyRadius: NaN }, { bodyCenter: { x: Infinity, y: 0, z: 0 } }, { playerCollisionRadius: 0 }])
    assert.throws(() => createForestScene({ ...defaults, ...patch }));
});
