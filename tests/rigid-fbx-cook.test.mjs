import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshPhongMaterial } from 'three';
import { cookRigidScene } from '../tools/cook-rigid-fbx.mjs';

const options = { metersPerUnit: 2, sourceUp: 'Z' };
function fixture() {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([0,0,1, 0,0,1, 0,0,1], 3));
  geometry.setAttribute('uv', new Float32BufferAttribute([0,0, 1,0, 0,1], 2));
  const root = new Group();
  const mesh = new Mesh(geometry, new MeshPhongMaterial()); root.add(mesh);
  return { root, mesh, geometry };
}
function close(a, b) { assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`); }

test('explicit units/up axis, source triangles, UVs and normals survive cooking', () => {
  const { root, mesh, geometry } = fixture(); mesh.position.z = 10;
  const before = geometry.attributes.position.array.slice();
  const data = cookRigidScene(root, options), result = data.meshes[0];
  assert.equal(data.triangleCount, 1); assert.equal(data.units, 'meters');
  assert.deepEqual(result.indices, [0,1,2]);
  assert.deepEqual(result.uvs, [0,0,1,0,0,1]);
  close(result.positions[1], 20); close(result.positions[8], -2);
  close(result.normals[1], 1); close(result.normals[2], 0);
  assert.deepEqual(result.components[0].triangleIndices, [0]);
  assert.deepEqual(geometry.attributes.position.array, before);
  result.positions[0] = 999; assert.equal(geometry.attributes.position.getX(0), 0);
  assert.equal(data.materials[0].properties.transparent, false);
});

test('mirrored and nonuniform transforms retain winding and normalized normals', () => {
  const { root, mesh } = fixture(); mesh.scale.set(-2, 3, 4);
  const result = cookRigidScene(root, { ...options, sourceUp: 'Y' }).meshes[0];
  assert.deepEqual(result.indices, [0,2,1]);
  result.normals.slice(0,3).forEach((v, i) => close(v, [0,0,1][i]));
  close(result.positions[3], -4); close(result.positions[7], 6);
});

test('indexed groups preserve material slots and hidden parent visibility', () => {
  const { root, mesh, geometry } = fixture(); root.visible = false;
  geometry.setIndex([0,1,2, 2,1,0]);
  mesh.material = [mesh.material, new MeshPhongMaterial()];
  geometry.addGroup(0,3,0); geometry.addGroup(3,3,1);
  const result = cookRigidScene(root, options).meshes[0];
  assert.equal(result.visible, false); assert.equal(result.materials.length, 2);
  assert.deepEqual(result.indices, [0,1,2,2,1,0]);
  assert.deepEqual(result.groups, geometry.groups);
  assert.deepEqual(result.components[0].triangleIndices, [0,1]);
});

test('cooking refuses implicit scale/axis and data it cannot preserve', () => {
  const { root, mesh, geometry } = fixture();
  for (const bad of [{}, { ...options, metersPerUnit: 0 }, { ...options, sourceUp: 'X' }]) {
    assert.throws(() => cookRigidScene(root, bad));
  }
  mesh.scale.z = 0; assert.throws(() => cookRigidScene(root, options), /singular/);
  mesh.scale.z = 1; geometry.setDrawRange(0, 3);
  assert.throws(() => cookRigidScene(root, options), /draw range/);
  geometry.setDrawRange(0, Infinity);
  geometry.setAttribute('color', new Float32BufferAttribute(new Array(9).fill(1), 3));
  assert.throws(() => cookRigidScene(root, options), /unsupported attributes/);
  geometry.deleteAttribute('color'); geometry.deleteAttribute('normal');
  assert.throws(() => cookRigidScene(root, options), /normals/);
});

test('material holes/overlaps and malformed UV/deformation are rejected', () => {
  const { root, geometry } = fixture(); geometry.addGroup(0, 0, 0);
  assert.throws(() => cookRigidScene(root, options), /cover mesh/);
  geometry.clearGroups(); geometry.addGroup(0,3,5);
  assert.throws(() => cookRigidScene(root, options), /material groups/);
  geometry.clearGroups(); geometry.attributes.uv.setX(0, NaN);
  assert.throws(() => cookRigidScene(root, options), /complete UVs/);
  geometry.attributes.uv.setX(0, 0); geometry.morphAttributes.position = [geometry.attributes.position];
  assert.throws(() => cookRigidScene(root, options), /deformation cooker/);
});
