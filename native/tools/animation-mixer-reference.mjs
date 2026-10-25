import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as THREE from 'three';
import { JSDOM } from 'jsdom';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { prepareCharacterModel } from '../../engine/character/prepare-model.mjs';

// Portable inline of tools/character-cook.mjs loadCharacterSources (cook module absent here).
const clipFiles = {
  idle: 'breathing-idle-mesh.fbx', running: 'running.fbx', running2: 'running-2.fbx',
  jumping: 'jumping.fbx', runningJump: 'jump-run.fbx', falling: 'falling.fbx',
};
function loadCharacterSources() {
  const dom = new JSDOM();
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  window.URL.createObjectURL = () => 'blob:offline-texture';
  window.URL.revokeObjectURL = () => {};
  const loader = new FBXLoader();
  const roots = {};
  for (const [name, file] of Object.entries(clipFiles)) {
    const bytes = readFileSync(new URL(`../../assets/character/${file}`, import.meta.url));
    roots[name] = loader.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  }
  return roots;
}

const source = readFileSync(new URL('../../engine/character/index.js', import.meta.url), 'utf8');
const start = source.indexOf('  function playState(nextState)');
const end = source.indexOf('\n  return {', start);
if (start < 0 || end < 0) throw new Error('Production playState not found');
const constants = ['FADE_SEC', 'RUNNING2_TIME_SCALE'].map(name => {
  const match = source.match(new RegExp(`const ${name} = [^;]+;`));
  if (!match) throw new Error(`Missing ${name}`);
  return match[0];
}).join('\n');
const roots = loadCharacterSources();
const root = roots.idle;
const mesh = prepareCharacterModel(root, 1.76);
const original = [];
root.traverse(n => original.push([n, n.position.clone(), n.quaternion.clone(), n.scale.clone()]));
const sequences = [];
for (const dt of [0, 1/30, 1/60, 1/120, 1/480, 1/1000]) {
  for (const [n, p, q, s] of original) { n.position.copy(p); n.quaternion.copy(q); n.scale.copy(s); }
  const mixer = new THREE.AnimationMixer(root);
  const actions = Object.fromEntries(Object.entries(roots).map(([name, r]) => {
    const a = mixer.clipAction(r.animations[0]);
    a.setLoop(THREE.LoopRepeat, Infinity);
    if (name === 'running2') a.setEffectiveTimeScale(1.08);
    return [name, a];
  }));
  actions.idle.play();
  const context = vm.createContext({actions});
  vm.runInContext(`${constants}\nlet currentState = 'idle'; let currentAction = actions.idle;
    ${source.slice(start, end)}\nthis.play = playState;`, context);
  const frames = [];
  const sequence = [
    ['idle', 8], ['running', 18], ['running2', 2], ['falling', 2], ['idle', 1],
    ['runningJump', 8], ['jumping', 16], ['falling', 20], ['idle', 20],
    ['running', 8], ['running2', 18], ['runningJump', 18], ['idle', 18],
  ];
  for (const [name, count] of sequence) for (let frame = 0; frame < count; frame++) {
    context.play(name);
    // Include a long step to exercise loop wrapping, without baking a reference file.
    const step = name === 'idle' && frame === count-1 ? 3.5 : dt;
    mixer.update(Number.isFinite(step) ? Math.max(step, 0) : 0);
    root.updateMatrixWorld(true);
    mesh.skeleton.update();
    const samples = Object.entries(actions).filter(([, a]) => a.getEffectiveWeight() > 0 && a.isScheduled())
      .map(([name, a]) => ({name, seconds: a.time, weight: a.getEffectiveWeight(), duration: a.getClip().duration}));
    const vertices = [];
    for (let index = 0; index < mesh.geometry.attributes.position.count; index += 2011) {
      const position = new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, index);
      mesh.applyBoneTransform(index, position).applyMatrix4(mesh.matrixWorld);
      const normal = new THREE.Vector4(mesh.geometry.attributes.normal.getX(index),
        mesh.geometry.attributes.normal.getY(index), mesh.geometry.attributes.normal.getZ(index), 0)
        .applyMatrix4(mesh.bindMatrix);
      const blended = new THREE.Vector4(0, 0, 0, 0);
      for (let j = 0; j < 4; j++) {
        const bone = mesh.geometry.attributes.skinIndex.getComponent(index, j);
        const weight = mesh.geometry.attributes.skinWeight.getComponent(index, j);
        const matrix = new THREE.Matrix4().fromArray(mesh.skeleton.boneMatrices, bone*16);
        blended.add(normal.clone().applyMatrix4(matrix).multiplyScalar(weight));
      }
      blended.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
      vertices.push({index, position: position.toArray(),
        normal: new THREE.Vector3(blended.x, blended.y, blended.z).normalize().toArray()});
    }
    frames.push({name, dt: step, samples, vertices});
  }
  sequences.push(frames);
  mixer.stopAllAction();
}
console.log(JSON.stringify(sequences));

