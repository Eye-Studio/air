import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { JSDOM } from 'jsdom';
import { prepareCharacterModel } from '../engine/character/prepare-model.mjs';
import { prepareBindSkinData, skinVertices, maxSkinError } from '../engine/character/skinning.mjs';
import { packSkinGpuBind, packSkinGpuPose } from '../engine/character/skin-gpu-input.mjs';
import { createCharacterSkinWGSL } from '../shaders/webgpu/character-skin.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
export async function buildCharacterSkinFixture() {
  const previous = { window: globalThis.window, document: globalThis.document };
  const dom = new JSDOM(); globalThis.window = dom.window; globalThis.document = dom.window.document;
  dom.window.URL.createObjectURL = () => 'blob:offline-skin-qa';
  dom.window.URL.revokeObjectURL = () => {};
  try {
    const roots = {};
    for (const [name, file] of [['idle', 'breathing-idle-mesh.fbx'], ['run', 'running.fbx'], ['jump', 'jumping.fbx']]) {
      const data = await readFile(new URL(`../assets/character/${file}`, import.meta.url));
      roots[name] = new FBXLoader().parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
    }
    const root = roots.idle, mesh = prepareCharacterModel(root, 1.76);
    const data = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
    const files = { 'skin.wgsl': createCharacterSkinWGSL(),
      'bind.bin': bytes(packSkinGpuBind(data, { boneCount: mesh.skeleton.bones.length })) }, cases = [];
    const mixer = new THREE.AnimationMixer(root);
    let previousAction;
    for (const [name, fraction] of [['idle', .37], ['run', .25], ['jump', .55]]) {
      previousAction?.stop();
      const clip = roots[name].animations[0], action = mixer.clipAction(clip);
      action.reset().play(); previousAction = action; mixer.setTime(clip.duration * fraction);
      root.updateMatrixWorld(true); mesh.skeleton.update();
      const pose = packSkinGpuPose({ boneMatrices: mesh.skeleton.boneMatrices,
        bindMatrixInverse: mesh.bindMatrixInverse.elements, matrixWorld: mesh.matrixWorld.elements,
        vertexCount: data.vertexCount });
      const positions = new Float32Array(data.vertexCount * 3), normals = positions.slice();
      skinVertices(data, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements,
        mesh.matrixWorld.elements, positions, normals);
      const qPositions = positions.slice(), qNormals = normals.slice();
      const uniforms = new Float32Array(pose.uniform.buffer, pose.uniform.byteOffset, 32);
      skinVertices(data, pose.bones, uniforms.subarray(0, 16), uniforms.subarray(16, 32), qPositions, qNormals);
      const rounding = maxSkinError(positions, normals, qPositions, qNormals, data.vertexCount);
      files[`${name}-bones.bin`] = bytes(pose.bones); files[`${name}-pose.bin`] = bytes(pose.uniform);
      files[`${name}-positions.bin`] = bytes(positions); files[`${name}-normals.bin`] = bytes(normals);
      cases.push({ name, bind: 'bind.bin', vertices: data.vertexCount, hostMatrixRounding: rounding });
    }
    // Explicitly exercises the double-threshold boundary and a zero normal/pose.
    const identity = Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
    const thresholdData = { vertexCount: 3, bindPositions: new Float32Array([1,2,3,4,5,6,0,0,0]),
      bindNormals: new Float32Array([1,0,0,0,1,0,0,0,0]),
      skinIndices: new Uint16Array(12), skinWeights: new Float32Array([1e-4,1,0,0,0,0,0,0,1,0,0,0]) };
    const p = new Float32Array(9), n = new Float32Array(9);
    skinVertices(thresholdData, identity, identity, identity, p, n);
    const pose = packSkinGpuPose({ boneMatrices: identity, bindMatrixInverse: identity, matrixWorld: identity, vertexCount: 3 });
    files['threshold-bind.bin'] = bytes(packSkinGpuBind(thresholdData, { boneCount: 1 }));
    files['threshold-bones.bin'] = bytes(pose.bones); files['threshold-pose.bin'] = bytes(pose.uniform);
    files['threshold-positions.bin'] = bytes(p); files['threshold-normals.bin'] = bytes(n);
    cases.push({ name: 'threshold', bind: 'threshold-bind.bin', vertices: 3 });
    return { files, fixture: { schema: 1, scope: 'Authored FBX skeletal-pose numerical parity only; no RHI/game/history/FPS acceptance',
      tolerances: { position: .0001, normal: .0001 }, cases,
      files: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, sha(data)])) } };
  } finally {
    dom.window.close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
}

export async function stageCharacterSkinFixture(destination) {
  if (!destination || !path.isAbsolute(destination) || path.basename(path.dirname(destination)) !== 'tests'
    || !/^character-skin-qa-[a-z0-9-]+$/.test(path.basename(destination))) throw Error('NEW absolute host tests/character-skin-qa-* directory required');
  const b = await buildCharacterSkinFixture();
  const html = await readFile(new URL('../tests/character-skin-gpu.html', import.meta.url));
  await mkdir(destination);
  for (const [name, data] of Object.entries(b.files)) await writeFile(path.join(destination, name), data, { flag: 'wx' });
  await writeFile(path.join(destination, 'fixture.json'), JSON.stringify(b.fixture), { flag: 'wx' });
  await writeFile(path.join(destination, 'index.html'), html, { flag: 'wx' });
  return b.fixture;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await stageCharacterSkinFixture(process.argv[2])));
}
