import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { JSDOM } from 'jsdom';
import { prepareCharacterModel } from '../engine/character/prepare-model.mjs';
import { prepareBindSkinData, skinVertices } from '../engine/character/skinning.mjs';

function requireArray(value, length, label) {
  if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite)) {
    throw new Error(`Invalid character raster fixture ${label}`);
  }
}

/** Reject incomplete fixtures before a runner allocates raster resources. */
export function validateCharacterRasterPairFixture(fixture) {
  const { source, mesh, cases, textures } = fixture ?? {};
  const data = source?.skinData;
  const count = data?.vertexCount;
  if (!Number.isSafeInteger(count) || count <= 0 || mesh?.vertexCount !== count
    || !Number.isSafeInteger(source?.boneCount) || source.boneCount <= 0
    || !Number.isSafeInteger(mesh?.indexCount) || mesh.indexCount <= 0
    || mesh.indexCount % 3 !== 0 || mesh.staticUvs !== true) {
    throw new Error('Invalid character raster fixture mesh/source schema');
  }
  for (const [key, components] of Object.entries({ bindPositions: 3, bindNormals: 3, skinIndices: 4, skinWeights: 4 })) {
    requireArray(data[key], count * components, `skinData.${key}`);
  }
  if (!data.skinIndices.every(i => Number.isInteger(i) && i >= 0 && i < source.boneCount)) {
    throw new Error('Invalid character raster fixture bone index');
  }
  requireArray(source.uvs, count * 2, 'source.uvs');
  requireArray(mesh.uvs, count * 2, 'mesh.uvs');
  requireArray(mesh.indices, mesh.indexCount, 'mesh.indices');
  if (!mesh.indices.every(i => Number.isInteger(i) && i >= 0 && i < count)
    || !mesh.uvs.every((uv, i) => uv === source.uvs[i])) {
    throw new Error('Invalid character raster fixture topology/UVs');
  }
  if (!Array.isArray(cases) || cases.length !== 4) throw new Error('Invalid character raster fixture cases');
  for (const [i, entry] of cases.entries()) {
    if (entry?.name !== ['idle', 'run', 'run-turn', 'jump'][i]) throw new Error('Invalid character raster fixture case order');
    for (const key of ['positions', 'normals', 'previousPositions']) requireArray(entry[key], count * 3, key);
    requireArray(entry.pose?.boneMatrices, source.boneCount * 16, 'pose.boneMatrices');
    for (const key of ['bindMatrixInverse', 'matrixWorld']) requireArray(entry.pose?.[key], 16, `pose.${key}`);
    for (const key of ['modelMatrix', 'previousModelMatrix']) requireArray(entry[key], 16, key);
    const previous = cases[Math.max(0, i - 1)];
    if (!entry.previousPositions.every((value, j) => value === previous.positions[j])
      || !entry.previousModelMatrix.every((value, j) => value === previous.modelMatrix[j])) {
      throw new Error('Invalid character raster fixture previous case');
    }
  }
  if (!textures || ['color', 'normal', 'metallic', 'roughness'].some(key =>
    typeof textures[key] !== 'string' || !textures[key].length) || typeof textures.flipY !== 'boolean') {
    throw new Error('Invalid character raster fixture material schema');
  }
  return fixture;
}

/** Full authored mesh/host poses, with separate camera-relative model placement. No GPU packing. */
export async function createCharacterRasterPairFixture() {
  const textures = JSON.parse(await readFile(new URL('../engine/character/material-textures.json', import.meta.url), 'utf8'));
  const previousGlobals = Object.fromEntries(['window', 'document'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const dom = new JSDOM();
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  dom.window.URL.createObjectURL = () => 'blob:offline-raster-pair';
  dom.window.URL.revokeObjectURL = () => {};
  try {
    const roots = {};
    for (const [name, file] of [['idle', 'breathing-idle-mesh.fbx'], ['run', 'running.fbx'], ['jump', 'jumping.fbx']]) {
      const bytes = await readFile(new URL(`../assets/character/${file}`, import.meta.url));
      roots[name] = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
      if (!roots[name].animations[0]?.tracks.length || !(roots[name].animations[0].duration > 0)) {
        throw new Error(`Missing authored character animation schema: ${name}`);
      }
    }
    const root = roots.idle;
    const mesh = prepareCharacterModel(root, 1.76);
    for (const [key, size] of Object.entries({ position: 3, normal: 3, uv: 2, skinIndex: 4, skinWeight: 4 })) {
      const attr = mesh.geometry.attributes[key];
      if (!attr || attr.itemSize !== size || attr.count !== mesh.geometry.attributes.position.count) {
        throw new Error(`Missing authored character geometry schema: ${key}`);
      }
    }
    if (!mesh.geometry.index || !mesh.skeleton?.bones.length) throw new Error('Missing authored character index/skeleton schema');
    const data = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
    const uvs = Array.from(mesh.geometry.attributes.uv.array);
    const indices = Array.from(mesh.geometry.index.array);
    const mixer = new THREE.AnimationMixer(root);
    const cases = [];
    let action;
    for (const [name, clipName, fraction, x, y, turn] of [
      ['idle', 'idle', .2, 0, -.9, 0],
      ['run', 'run', .25, .08, -.9, 0],
      ['run-turn', 'run', .6, .16, -.9, 35],
      ['jump', 'jump', .5, .2, -.6, 0],
    ]) {
      action?.stop();
      const clip = roots[clipName].animations[0];
      action = mixer.clipAction(clip);
      action.reset().play();
      mixer.setTime(clip.duration * fraction);
      root.updateMatrixWorld(true);
      mesh.skeleton.update();
      const positions = new Float32Array(data.vertexCount * 3);
      const normals = new Float32Array(positions.length);
      // Use original host matrices, not an f32 GPU-uniform round trip.
      skinVertices(data, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements,
        mesh.matrixWorld.elements, positions, normals);
      const modelMatrix = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(turn));
      modelMatrix.setPosition(x, y, -4);
      const entry = { name, positions: Array.from(positions), normals: Array.from(normals),
        pose: { boneMatrices: Array.from(mesh.skeleton.boneMatrices),
          bindMatrixInverse: Array.from(mesh.bindMatrixInverse.elements), matrixWorld: Array.from(mesh.matrixWorld.elements) },
        modelMatrix: modelMatrix.toArray() };
      const previous = cases.at(-1) ?? entry;
      entry.previousPositions = previous.positions.slice();
      entry.previousModelMatrix = previous.modelMatrix.slice();
      cases.push(entry);
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    return validateCharacterRasterPairFixture({
      source: { boneCount: mesh.skeleton.bones.length, uvs: uvs.slice(),
        skinData: Object.fromEntries(Object.entries(data).map(([key, value]) =>
          [key, key === 'vertexCount' ? value : Array.from(value)])) },
      mesh: { vertexCount: data.vertexCount, indexCount: indices.length, indices, uvs, staticUvs: true },
      cases, textures,
    });
  } finally {
    dom.window.close();
    for (const [key, descriptor] of Object.entries(previousGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}
