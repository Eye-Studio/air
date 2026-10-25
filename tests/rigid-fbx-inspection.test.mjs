import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshPhongMaterial,
  Matrix4, TextureLoader } from 'three';
import { inspectRigidGeometry, inspectRigidScene, withOfflineTextures }
  from '../tools/inspect-rigid-fbx.mjs';

function geometry(positions, indices) {
  const result = new BufferGeometry();
  result.setAttribute('position', new Float32BufferAttribute(positions, 3));
  result.setAttribute('uv', new Float32BufferAttribute(new Array(positions.length / 3 * 2).fill(0), 2));
  if (indices) result.setIndex(indices);
  return result;
}

const soup = [0,0,0, 1,0,0, 0,1,0, 1,0,0, 1,1,0, 0,1,0,
  5,0,0, 6,0,0, 5,1,0];

test('nonindexed UV seams weld exactly without mutation; every triangle appears once', () => {
  const g = geometry(soup);
  g.attributes.uv.setXY(3, 0.7, 0.8);
  const before = g.attributes.position.array.slice();
  const uv = g.attributes.uv.array.slice();
  const report = inspectRigidGeometry(g);
  assert.equal(report.triangleCount, 3);
  assert.deepEqual(report.components.map(c => c.triangleIndices), [[0, 1], [2]]);
  assert.deepEqual(report.components.flatMap(c => c.triangleIndices), [0, 1, 2]);
  assert.equal(report.components[0].weldedPositionCount, 4);
  assert.deepEqual(g.attributes.position.array, before);
  assert.deepEqual(g.attributes.uv.array, uv);
  assert.equal(g.index, null);
  assert.deepEqual(inspectRigidGeometry(g), report);
});

test('indexed triangles, duplicate/degenerate triangles and unused vertices are retained', () => {
  const g = geometry([0,0,0, 1,0,0, 0,1,0, 9,9,9], [0,1,2, 0,1,2, 2,2,2]);
  const report = inspectRigidGeometry(g);
  assert.equal(report.triangleCount, 3);
  assert.equal(report.unreferencedVertexCount, 1);
  assert.deepEqual(report.components[0].triangleIndices, [0,1,2]);
  assert.deepEqual(report.worldBounds.max, [1,1,0]);
  assert.equal(g.index.count, 9);
});

test('near positions do not silently tolerance-weld; vertex-only adjacency is explicit', () => {
  const g = geometry([0,0,0, 1,0,0, 0,1,0, 0,0,0, -1,0,0, 0,-1,0,
    0,0,0.000001, 4,0,0, 4,1,0]);
  const report = inspectRigidGeometry(g);
  assert.deepEqual(report.components.map(c => c.triangleIndices), [[0,1], [2]]);
  assert.equal(report.welding.tolerance, 0);
});

test('hierarchy and nested transformed bounds/material references are JSON-safe and stable', () => {
  const root = new Group();
  root.position.set(10,20,30);
  const group = new Group(); group.scale.set(2,3,4); root.add(group);
  const material = new MeshPhongMaterial({ color: 0x123456 });
  const a = new Mesh(geometry([0,0,0, 1,0,0, 0,1,1]), material);
  a.name = 'actual mesh'; group.add(a);
  group.add(new Mesh(geometry([0,0,0, 1,0,0, 0,1,1]), material));
  const report = inspectRigidScene(root);
  assert.deepEqual(report.meshes[0].worldBounds, {
    min: [10,20,30], max: [12,23,34], size: [2,3,4],
  });
  assert.equal(report.hierarchy[2].parent, 'node-0/0');
  assert.equal(report.hierarchy[2].name, 'actual mesh');
  assert.equal(report.materials.length, 1);
  assert.deepEqual(report.meshes[0].materials, report.meshes[1].materials);
  assert.equal(report.triangleCount, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
  assert.deepEqual(inspectRigidScene(root), report);
});

test('rotation bounds use transformed vertices rather than transformed local AABB', () => {
  const report = inspectRigidGeometry(geometry([0,0,0, 1,0,0, 0,1,0]),
    new Matrix4().makeRotationZ(Math.PI / 4));
  assert.ok(Math.abs(report.worldBounds.max[1] - Math.SQRT1_2) < 1e-12);
});

test('finite geometry/UV checks expose invalid data without nonfinite JSON bounds', () => {
  const g = geometry([0,0,0, 1,0,0, 0,1,0]);
  g.attributes.uv.setX(0, Infinity);
  let report = inspectRigidGeometry(g);
  assert.equal(report.checks.uvValid, false);
  assert.equal(report.checks.geometryFinite, false);
  g.attributes.position.setY(0, NaN);
  report = inspectRigidGeometry(g);
  assert.equal(report.components, null);
  assert.equal(report.worldBounds, null);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

test('malformed indices and incomplete triangles reject rather than dropping topology', () => {
  assert.throws(() => inspectRigidGeometry(geometry([0,0,0, 1,0,0])), /incomplete triangle/);
  assert.throws(() => inspectRigidGeometry(geometry([0,0,0], [0,1,0])), /invalid index/);
  assert.throws(() => inspectRigidGeometry(geometry([0,0,0], [0,0,0,0])), /incomplete triangle/);
});

test('empty geometry and absent UV are explicit', () => {
  const g = geometry([]); g.deleteAttribute('uv');
  const report = inspectRigidGeometry(g);
  assert.equal(report.worldBounds, null);
  assert.deepEqual(report.components, []);
  assert.equal(report.checks.uvPresent, false);
  assert.equal(report.checks.uvValid, null);
});

test('offline texture metadata never decodes images and restores globals on success/failure', () => {
  const original = TextureLoader.prototype.load;
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const texture = withOfflineTextures(() => new TextureLoader().setPath('/offline/').load('image.png'));
  assert.equal(texture.image, null);
  assert.deepEqual(texture.userData.inspectionSource,
    { uri: 'image.png', loaderPath: '/offline/', decoded: false });
  assert.equal(TextureLoader.prototype.load, original);
  assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), windowDescriptor);
  assert.throws(() => withOfflineTextures(() => { throw new Error('parse failed'); }), /parse failed/);
  assert.equal(TextureLoader.prototype.load, original);
  assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), windowDescriptor);
});
