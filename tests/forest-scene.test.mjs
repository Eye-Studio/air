import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import { bakeForestBark, barkURL } from '../tools/bake-forest-bark.mjs';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import {buildMeshClusters,selectMeshClusterRanges} from '../engine/render/mesh-clusters.mjs';

const scope = { window: {}, Math: Object.assign(Object.create(Math), { random() { throw Error('Unseeded forest randomness'); } }) };
for (const name of ['world', 'scene', 'terrain/runtime-patch']) vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
const apis = scope.window;
const defaults = { apis, maxSpheres: 32, playerIndex: 0, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
  normalize3: apis.EngineWorld.normalize3, playerCollisionRadius: .36, playerGroundOffset: .89, sceneSeed: 42 };
const scene = createForestScene(defaults), { forest } = scene, { mesh } = forest;
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const point = index => Array.from(mesh.positions.subarray(index * 3, index * 3 + 3));

test('actual forest cluster selection drops no triangle with a visible vertex',()=>{
  const clusters=buildMeshClusters(mesh);
  assert.ok(clusters.length>1&&clusters.length<=256);
  assert.equal(clusters.reduce((n,c)=>n+c.indexCount,0),mesh.indices.length);
  const projection=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,1,0,0,-.1,0]);
  const model=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,-1.8,0,1]);
  const ranges=selectMeshClusterRanges(clusters,projection,model);
  const selected=ranges.reduce((n,r)=>n+r.indexCount,0);
  assert.ok(selected>0&&selected<mesh.indices.length);
  for(let index=0;index<mesh.indices.length;index+=3){
    const visible=[0,1,2].some(offset=>{
      const [x,y,z]=point(mesh.indices[index+offset]),h=y+model[13];
      return z>=.1&&Math.abs(x)<=z&&Math.abs(h)<=z;
    });
    if(visible)assert.ok(ranges.some(r=>index>=r.firstIndex&&index+3<=r.firstIndex+r.indexCount),'Visible triangle '+index);
  }
});

test('forest owns one player, no house/ring, dense bare trees and bounded single-material geometry', () => {
  assert.equal(scene.sceneMode, 'forest'); assert.equal(scene.orbitalRing, null);
  assert.equal(scene.spheres.length, 1); assert.equal(scene.spheres[0], scene.playerSphere);
  assert.equal(forest.trees.length, 1088); assert.equal(scene.sceneObjects.length, 3264);
  assert.equal(mesh.indices.length / 3, 79632); assert.equal(mesh.positions.length / 3, 88752);
  assert.ok(forest.trees.length <= 1200); assert.ok(mesh.indices.length / 3 <= 80000);
  assert.equal(mesh.positions.length, mesh.normals.length); assert.equal(mesh.uvs.length, mesh.positions.length / 3 * 2);
  assert.ok([mesh.positions, mesh.normals, mesh.uvs].every(a => a.every(Number.isFinite)));
  assert.ok(mesh.indices.every(i => i < mesh.positions.length / 3));
  assert.ok([mesh.positions, mesh.normals, mesh.uvs, mesh.indices].reduce((n, a) => n + a.byteLength, 0) < 7 * 1024 ** 2);
  assert.equal(mesh.materials.length, 1); assert.deepEqual(mesh.groups, [{ start: 0, count: mesh.indices.length, materialIndex: 0 }]);
  assert.equal(mesh.frontFace, 'ccw'); assert.equal(forest.textureURL, 'assets/forest/bark.png');
  assert.equal((readFileSync(new URL('../assets/forest/palette.svg', import.meta.url), 'utf8').match(/<rect /g) ?? []).length, 8);
  assert.ok(mesh.bounds.min.every((x, i) => x < mesh.bounds.max[i]));
});

test('forest publishes one real terrain patch and merges grass only, never duplicate terrain triangles', () => {
  const { ground, grassRange } = forest;
  assert.equal(scene.terrainPatch, ground.patch); assert.equal(ground.transform, scene.terrainPatch.transform);
  assert.equal(ground.groundMesh.positions, scene.terrainPatch.mesh.positions);
  assert.equal(ground.groundMesh.indices, scene.terrainPatch.mesh.indices);
  assert.equal(scene.terrainPatch.mesh.triangleCount, 28800);
  assert.equal(ground.tufts.length, 2500); assert.equal(grassRange.start / 3, 69632);
  assert.equal(grassRange.count / 3, 10000); assert.equal(grassRange.start + grassRange.count, mesh.indices.length);
  assert.equal(forest.trees.reduce((n, t) => n + t.indexCount, 0) + grassRange.count, mesh.indices.length);
  assert.deepEqual(mesh.positions.subarray(grassRange.vertexStart * 3), ground.grassMesh.positions);
  assert.deepEqual(mesh.normals.subarray(grassRange.vertexStart * 3), ground.grassMesh.normals);
  assert.deepEqual(mesh.uvs.subarray(grassRange.vertexStart * 2), ground.grassMesh.uvs);
  for (let i = 0; i < grassRange.count; i++)
    assert.equal(mesh.indices[grassRange.start + i], ground.grassMesh.indices[i] + grassRange.vertexStart);
  const spawn = scene.terrainPatch.localToWorld({ x: 0, y: scene.terrainPatch.queryLocal(0, 0).height + defaults.playerGroundOffset, z: 0 });
  assert.deepEqual(scene.playerSphere.pos, spawn);
  assert.throws(() => scene.localSurfacePoint(121, 0, 0), /outside authored terrain/);
  assert.throws(() => createForestScene({ ...defaults, apis: { ...apis, EngineTerrainRuntimePatch: null } }), /authored terrain/);
});

test('tree root caps and first collider offsets use the same sampled triangle base and radial tree frame', () => {
  const { patch } = forest.ground;
  let highest = -Infinity, lowest = Infinity;
  for (const tree of forest.trees) {
    const height = patch.queryLocal(tree.east, -tree.north).height;
    assert.equal(tree.groundHeight, height); highest = Math.max(highest, height); lowest = Math.min(lowest, height);
    const expected = patch.localToWorld({ x: tree.east, y: height, z: -tree.north });
    assert.deepEqual(scene.localSurfacePoint(tree.east, 0, tree.north), expected);
    const baseDelta = sub(Object.values(expected), Object.values(forest.anchor));
    const localBase = forest.axes.map(axis => dot(baseDelta, axis));
    // First side contributes six indices; its following bottom-cap centre is the root.
    const cap = point(mesh.indices[tree.indexStart + 6]);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(cap[k] - localBase[k]) < 4e-6);
    const frame = apis.EngineScene.createLocalBox(scene, 'test-tree-frame', tree.east, 0, tree.north, 1, 1, 1);
    const radial = apis.EngineWorld.getUpAt(expected, defaults.bodyCenter);
    for (const key of ['x', 'y', 'z']) assert.ok(Math.abs(frame.axisY[key] - radial[key]) < 1e-12);
    const ring = tree.rings[1].center, basis = [frame.axisX, frame.axisY, frame.axisZ].map(Object.values);
    const first = scene.sceneObjects[tree.colliderStart];
    for (let k = 0; k < 3; k++) {
      const midpoint = Object.values(expected)[k] + basis.reduce((sum, axis, j) => sum + axis[k] * ring[j] / 2, 0);
      assert.ok(Math.abs(Object.values(first.center)[k] - midpoint) < 1e-9);
    }
  }
  assert.ok(highest > .1 && lowest < -.1, 'actual irregular terrain, not a flat support plane');
});

test('every bare trunk face has outward CCW winding, including both end caps', () => {
  for (const tree of forest.trees) {
    assert.equal(tree.parts.length, 3); assert.ok(tree.height >= 30 && tree.height <= 46);
    assert.equal(tree.trunkHeight, tree.height); assert.equal(tree.indexCount / 3, 64);
    assert.ok(tree.parts.every(p => p.kind === 'trunk'));
    for (const part of tree.parts) {
      const center = [0, 0, 0];
      for (let j = part.start; j < part.start + part.count; j++) point(mesh.indices[j]).forEach((v, i) => { center[i] += v / part.count; });
      for (let j = part.start; j < part.start + part.count; j += 3) {
        const [a, b, c] = [0, 1, 2].map(k => point(mesh.indices[j + k])), u = sub(b, a), v = sub(c, a);
        const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...cross);
        const normal = Array.from(mesh.normals.subarray(mesh.indices[j] * 3, mesh.indices[j] * 3 + 3));
        assert.ok(length > 1e-8); assert.ok(dot(cross.map(x => x / length), normal) > .82);
        const centroid = a.map((x, i) => (x + b[i] + c[i]) / 3);
        assert.ok(dot(cross, sub(centroid, center)) > 0, part.kind);
      }
    }
  }
});

test('spawn clearing and oriented physics-only segments follow curved trunks on a curved planet', () => {
  const small = createForestScene({ ...defaults, bodyCenter: { x: 1e9, y: -2e9, z: 3e9 }, bodyRadius: 1000 });
  let curved = false;
  for (let i = 0; i < small.forest.trees.length; i++) {
    const tree = small.forest.trees[i];
    assert.equal(tree.colliderCount, 3); assert.equal(tree.colliderStart, i * 3);
    assert.ok(Math.abs(tree.rings[1].center[1] - 3) < 1e-14);
    const tip = tree.rings.at(-1).center;
    assert.ok(Math.hypot(tip[0], tip[2]) / tree.height >= .025);
    assert.ok(Math.hypot(tip[0], tip[2]) / tree.height <= .06);
    const middle = tree.rings[2].center;
    assert.ok(Math.hypot(middle[0] - tip[0] * .48, middle[2] - tip[2] * .48) > .18,
      'trunks must bend, not merely rotate a straight cylinder');
    const base = small.localSurfacePoint(tree.east, 0, tree.north), delta = sub([base.x, base.y, base.z], Object.values(small.forest.anchor));
    const local = small.forest.axes.map(a => dot(delta, a)); curved ||= local[1] < -1;
    const spawn = small.localSurfacePoint(0, 0, 0);
    const distance = Math.hypot(base.x - spawn.x, base.y - spawn.y, base.z - spawn.z);
    assert.ok(distance - Math.SQRT2 * tree.radius > 3);
    const trunkFirst = small.forest.mesh.indices[tree.indexStart], p = Array.from(small.forest.mesh.positions.subarray(trunkFirst * 3, trunkFirst * 3 + 3));
    assert.ok(Math.hypot(...sub(p, local)) <= tree.radius + 1e-4);
    for (let segment = 0; segment < 3; segment++) {
      const collider = small.sceneObjects[tree.colliderStart + segment], part = tree.parts[segment];
      assert.equal(collider.renderable, false); assert.equal(collider.type, 'box'); assert.equal(collider.static, true);
      assert.equal(collider.friction, .8); assert.equal(collider.restitution, 0);
      const axes = [collider.axisX, collider.axisY, collider.axisZ].map(a => [a.x, a.y, a.z]);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++)
        assert.ok(Math.abs(dot(axes[a], axes[b]) - Number(a === b)) < 1e-12);
      const cross = [axes[0][1] * axes[1][2] - axes[0][2] * axes[1][1],
        axes[0][2] * axes[1][0] - axes[0][0] * axes[1][2], axes[0][0] * axes[1][1] - axes[0][1] * axes[1][0]];
      assert.ok(dot(cross, axes[2]) > .999999999999, 'Jolt basis must not be mirrored');
      const centerDelta = sub(Object.values(collider.center), Object.values(small.forest.anchor));
      for (let j = part.start; j < part.start + part.count; j++) {
        const at = small.forest.mesh.indices[j] * 3, v = small.forest.mesh.positions.subarray(at, at + 3);
        const relative = centerDelta.map((c, k) => small.forest.axes.reduce((s, axis, n) => s + axis[k] * v[n], 0) - c);
        for (let k = 0; k < 3; k++) assert.ok(Math.abs(dot(relative, axes[k])) <= Object.values(collider.half)[k] + 2e-5,
          `visible segment outside collider: tree ${i}, segment ${segment}, axis ${k}`);
      }
      const spawnDelta = sub(Object.values(small.playerSphere.pos), Object.values(collider.center));
      const gap = axes.map((a, k) => Math.max(0, Math.abs(dot(spawnDelta, a)) - Object.values(collider.half)[k]));
      assert.ok(Math.hypot(...gap) > 3 + defaults.playerCollisionRadius, 'clear spawn includes leaning colliders');
    }
  }
  assert.equal(curved, true);
  assert.deepEqual(small.forest.fog.radii, [250, 160, 250]);
  const expected = Object.values(small.forest.anchor).map((x, i) => x + small.forest.axes[1][i] * 20);
  assert.deepEqual(small.forest.fog.center, expected);
});

test('forest fog has exactly 2.5 times the former 100m extinction', () => {
  assert.equal(forest.fog.visibilityMeters, 40); assert.equal(forest.fog.visibilityTransmission, .01);
  assert.equal(forest.fog.extinction, -Math.log(.01) / 40);
  assert.equal(forest.fog.extinction / (-Math.log(.01) / 100), 2.5);
});

test('slanted collision bounds enclose all sixteen tapered end-ring corners per section', t => {
  const cases = [scene, ...[0, 0xffffffff].map(sceneSeed => createForestScene({ ...defaults, sceneSeed,
    bodyRadius: 1000, bodyCenter: { x: 1e9, y: -2e9, z: 3e9 } }))];
  let corners = 0, sections = 0, maxOutside = 0;
  for (const built of cases) {
    const { mesh, anchor, axes: meshAxes, trees } = built.forest;
    for (const tree of trees) for (let segment = 0; segment < 3; segment++) {
      const box = built.sceneObjects[tree.colliderStart + segment], part = tree.parts[segment];
      const boxAxes = [box.axisX, box.axisY, box.axisZ].map(a => [a.x, a.y, a.z]);
      const half = [box.half.x, box.half.y, box.half.z];
      const centerDelta = sub([box.center.x, box.center.y, box.center.z], [anchor.x, anchor.y, anchor.z]);
      // Each side begins with bottom[i], top[i], bottom[next]. Caps occur
      // after the two side triangles, so this checks both complete octagons.
      const stride = segment === 1 ? 6 : 9, unique = new Set();
      assert.equal(part.count, stride * 8);
      for (let side = 0; side < 8; side++) for (const end of [0, 1]) {
        const at = mesh.indices[part.start + side * stride + end] * 3;
        const p = Array.from(mesh.positions.subarray(at, at + 3)); unique.add(p.join(','));
        const relative = centerDelta.map((c, k) => meshAxes.reduce((s, axis, j) => s + axis[k] * p[j], 0) - c);
        for (let k = 0; k < 3; k++) {
          const outside = Math.abs(dot(relative, boxAxes[k])) - half[k];
          maxOutside = Math.max(maxOutside, outside);
          assert.ok(outside <= 2e-5, `end-ring corner outside section ${segment}, axis ${k}: ${outside}`);
        }
        corners++;
      }
      assert.equal(unique.size, 16); sections++;
    }
  }
  assert.equal(sections, 9792); assert.equal(corners, 156672);
  t.diagnostic(JSON.stringify({ sections, endRingCorners: corners, maxOutsideMeters: maxOutside,
    toleranceMeters: 2e-5, scope: 'F32 mesh reconstruction and F64 descriptor containment, not Jolt convex-radius contacts' }));
});

test('local F64 subtraction preserves trunk detail at trillion-metre translated anchors', () => {
  const translated = createForestScene({ ...defaults, bodyCenter: { x: 1e12, y: -1e12, z: 1e12 } });
  const moved = translated.forest.mesh.positions;
  assert.equal(moved.length, mesh.positions.length);
  for (let i = 0; i < moved.length; i++) assert.ok(Math.abs(moved[i] - mesh.positions[i]) < .001);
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

test('placement, bends, spawn and all physics descriptors match the original six-sided source', () => {
  const data = { spawn: scene.playerSphere.pos, colliders: scene.sceneObjects,
    trees: forest.trees.map(({ east, north, height, radius, rings }) => ({ east, north, height, radius, rings })) };
  // Captured from HEAD's original factory, not the new geometry buffers.
  assert.equal(createHash('sha256').update(JSON.stringify(data)).digest('hex'),
    '7fa31d99fc8a5962da55e68f4ccc8757449366ac0da82f170e48442800e286b9');
});

test('shared octagonal rings have inward irregularity, smooth radial normals and a duplicated UV seam', () => {
  const normal = i => Array.from(mesh.normals.subarray(i * 3, i * 3 + 3));
  const uv = i => Array.from(mesh.uvs.subarray(i * 2, i * 2 + 2));
  for (const tree of forest.trees) {
    const first = mesh.indices[tree.indexStart];
    const frame = apis.EngineScene.createLocalBox(scene, 'test-ring', tree.east, 0, tree.north, 1, 1, 1);
    const basis = [frame.axisX, frame.axisY, frame.axisZ].map(Object.values);
    const base = sub(Object.values(scene.localSurfacePoint(tree.east, 0, tree.north)), Object.values(forest.anchor));
    for (let ring = 0; ring < 4; ring++) {
      const at = first + ring * 9, descriptor = tree.rings[ring];
      assert.deepEqual(point(at), point(at + 8)); assert.deepEqual(normal(at), normal(at + 8));
      assert.equal(uv(at)[1], uv(at + 8)[1]);
      assert.ok(Math.abs(uv(at + 8)[0] - uv(at)[0] - 123 / 1024) < 1e-7);
      assert.ok(Math.abs(uv(at)[1] - descriptor.center[1] / 4) < 1e-6);
      const center = base.map((v, k) => v + basis.reduce((sum, axis, j) => sum + axis[k] * descriptor.center[j], 0));
      const localCenter = forest.axes.map(axis => dot(center, axis)), radii = [];
      for (let side = 0; side < 8; side++) {
        const p = point(at + side), radial = sub(p, localCenter), length = Math.hypot(...radial), n = normal(at + side);
        radii.push(length / descriptor.radius);
        assert.ok(length <= descriptor.radius + 1e-5 && length >= .899 * descriptor.radius);
        assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-6);
        assert.ok(dot(n, radial) / length > .98, 'normal follows smooth radial direction');
        assert.ok(dot(n, normal(at + side + 1)) > .69, 'no flat face normals');
        if (side) assert.ok(uv(at + side)[0] > uv(at + side - 1)[0]);
      }
      assert.ok(Math.max(...radii) - Math.min(...radii) > .01, 'not a regular octagon');
    }
    for (let segment = 0; segment < 2; segment++)
      assert.equal(mesh.indices[tree.parts[segment].start + 1], mesh.indices[tree.parts[segment + 1].start]);
    for (const segment of [0, 2]) {
      const part = tree.parts[segment], capNormal = normal(mesh.indices[part.start + 6]);
      for (let side = 0; side < 8; side++) for (let k = 6; k < 9; k++)
        assert.deepEqual(normal(mesh.indices[part.start + side * 9 + k]), capNormal);
    }
  }
});

test('offline bark PNG has deterministic pixels, seamless tiling, and unchanged grass swatches', () => {
  const bytes = readFileSync(barkURL), baked = bakeForestBark();
  assert.deepEqual(bytes, baked); assert.deepEqual(baked, bakeForestBark());
  const image = PNG.sync.read(bytes);
  assert.equal(image.width, 1024); assert.equal(image.height, 512);
  assert.equal(createHash('sha256').update(image.data).digest('hex'),
    'b7b52dbc285a470dd1eb584e1a58caa7997c19cd57b691ddf540a442bf3d5185');
  const pixel = (x, y) => Array.from(image.data.subarray((y * 1024 + x) * 4, (y * 1024 + x) * 4 + 4));
  for (let y = 0; y < 512; y++) {
    assert.deepEqual(pixel(258, y), pixel(381, y));
    assert.deepEqual(pixel(257, y), pixel(380, y)); assert.deepEqual(pixel(382, y), pixel(259, y));
  }
  for (let x = 256; x < 384; x++) assert.deepEqual(pixel(x, 0), pixel(x, 511));
  const palette = [...readFileSync(new URL('../assets/forest/palette.svg', import.meta.url), 'utf8').matchAll(/fill="#([\da-f]{6})"/g)]
    .map(m => [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)));
  for (const panel of [0, 1, 3, 4, 5, 6, 7])
    assert.deepEqual(pixel(panel * 128 + 64, 256), [...palette[panel], 255]);
  assert.ok(new Set(Array.from({ length: 124 }, (_, x) => pixel(258 + x, 100).join(','))).size > 30);
});
