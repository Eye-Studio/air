import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { createCharacterRasterPairFixture, validateCharacterRasterPairFixture } from '../tools/character-raster-pair-fixture.mjs';
import { skinVertices } from '../engine/character/skinning.mjs';

// One authored parse set shared by every test, including negative schema tests.
const fixture = await createCharacterRasterPairFixture();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('full authored topology and actual material mapping survive JSON serialization', async () => {
  const cooked = JSON.parse(await readFile(new URL('../assets/character/baked-v5/manifest.json', import.meta.url), 'utf8'));
  const material = JSON.parse(await readFile(new URL('../engine/character/material-textures.json', import.meta.url), 'utf8'));
  assert.equal(fixture.mesh.vertexCount, 65691);
  assert.equal(fixture.mesh.vertexCount, cooked.mesh.attributes.position.count);
  assert.equal(fixture.mesh.indexCount, 284400);
  assert.equal(fixture.mesh.indexCount, cooked.mesh.indices.count);
  assert.equal(fixture.source.boneCount, cooked.skeleton.length);
  assert.equal(fixture.mesh.staticUvs, true);
  assert.deepEqual(fixture.source.uvs, fixture.mesh.uvs);
  assert.deepEqual(fixture.textures, material);
  for (const key of ['color', 'normal', 'metallic', 'roughness']) {
    assert.equal(cooked.textures[key], `../textures/${material[key]}`);
  }
  const indexBytes = await readFile(new URL('../assets/character/baked-v5/indices.bin', import.meta.url));
  assert.deepEqual(fixture.mesh.indices, Array.from({ length: indexBytes.length / 4 }, (_, i) => indexBytes.readUInt32LE(i * 4)));
  // JSON canonicalizes signed zero; retain the original host matrices in memory.
  const roundTrip = JSON.parse(JSON.stringify(fixture));
  assert.equal(hash(roundTrip), hash(fixture));
  assert.equal(validateCharacterRasterPairFixture(roundTrip), roundTrip);
});

test('ordered authored poses match deterministic hashes', () => {
  assert.deepEqual(fixture.cases.map(entry => entry.name), ['idle', 'run', 'run-turn', 'jump']);
  assert.deepEqual(fixture.cases.map(entry => hash([entry.positions, entry.normals, entry.pose])),
    ['7b8cd7e89ce4623596233069c65b56e22c45cf0d6a8a9ad1963ed6f50576d2ec',
      'b5f6a59b45b49d480048de2e22b3e18c94a406dc734d9ee0b2bdd44605e66573',
      '81460eb1e8652cbce5ba6d8c4629c9aef37d88f773b073f7f3d8bf03db2b56f1',
      'b3051bb8b113c9a8f29df271bb3e310f8e67c47f8b75484a29b65cfa126c2b22']);
});

test('CPU streams use original host matrices with placement and turn separate', () => {
  const count = fixture.mesh.vertexCount;
  for (const [i, entry] of fixture.cases.entries()) {
    const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    skinVertices(fixture.source.skinData, entry.pose.boneMatrices, entry.pose.bindMatrixInverse,
      entry.pose.matrixWorld, positions, normals);
    assert.deepEqual(Array.from(positions), entry.positions);
    assert.deepEqual(Array.from(normals), entry.normals);
    assert.deepEqual(entry.pose.matrixWorld, fixture.cases[0].pose.matrixWorld);
    assert.ok(entry.pose.matrixWorld.some(value => value !== Math.fround(value)));
    const expected = new THREE.Matrix4().makeRotationY(i === 2 ? 35 * Math.PI / 180 : 0);
    expected.setPosition([0, .08, .16, .2][i], i === 3 ? -.6 : -.9, -4);
    assert.deepEqual(entry.modelMatrix, expected.toArray());
    assert.notDeepEqual(entry.modelMatrix, entry.pose.matrixWorld);
    assert.equal('cameraMatrix' in entry, false);
  }
});

test('previous pose and model are independent snapshots of the preceding case', () => {
  for (const [i, entry] of fixture.cases.entries()) {
    const previous = fixture.cases[Math.max(0, i - 1)];
    assert.deepEqual(entry.previousPositions, previous.positions);
    assert.deepEqual(entry.previousModelMatrix, previous.modelMatrix);
    assert.notEqual(entry.previousPositions, previous.positions);
    assert.notEqual(entry.previousModelMatrix, previous.modelMatrix);
    if (i) assert.notEqual(hash(entry.positions), hash(previous.positions));
  }
});

test('missing or malformed schema rejects without another FBX parse', () => {
  for (const key of ['source', 'mesh', 'cases', 'textures']) {
    assert.throws(() => validateCharacterRasterPairFixture({ ...fixture, [key]: undefined }), /Invalid character raster fixture/);
  }
  assert.throws(() => validateCharacterRasterPairFixture({ ...fixture, source: { ...fixture.source, skinData: {} } }), /schema/);
  assert.throws(() => validateCharacterRasterPairFixture({ ...fixture, textures: { ...fixture.textures, normal: undefined } }), /material schema/);
  const cases = fixture.cases.map(entry => ({ ...entry }));
  cases[2].pose = { ...cases[2].pose, matrixWorld: undefined };
  assert.throws(() => validateCharacterRasterPairFixture({ ...fixture, cases }), /pose.matrixWorld/);
  cases[2] = { ...fixture.cases[2], previousModelMatrix: fixture.cases[2].modelMatrix };
  assert.throws(() => validateCharacterRasterPairFixture({ ...fixture, cases }), /previous case/);
});
