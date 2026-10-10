import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareBindSkinData, skinVertices } from '../engine/character/skinning.mjs';

async function authoredPose(mode) {
  const { AnimationMixer } = await import('three');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { JSDOM } = await import('jsdom');
  const { prepareCharacterModel } = await import('../engine/character/prepare-model.mjs');
  const dom = new JSDOM(), previousWindow = globalThis.window, previousDocument = globalThis.document;
  let root, animated;
  try {
    globalThis.window = dom.window; globalThis.document = dom.window.document;
    dom.window.URL.createObjectURL = () => 'blob:offline-texture';
    dom.window.URL.revokeObjectURL = () => {};
    const loader = new FBXLoader();
    const load = file => {
      const bytes = readFileSync(new URL(`../assets/character/${file}`, import.meta.url));
      return loader.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    };
    root = load('breathing-idle-mesh.fbx');
    animated = mode === 'authored-idle' ? root : load(mode === 'authored-running' ? 'running.fbx' : 'jumping.fbx');
  } finally {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    dom.window.close();
  }
  const mesh = prepareCharacterModel(root, 1.76), mixer = new AnimationMixer(root);
  const data = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
  root.updateMatrixWorld(true); mesh.skeleton.update();
  const restPositions = new Float32Array(data.vertexCount * 3);
  skinVertices(data, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements,
    mesh.matrixWorld.elements, restPositions, new Float32Array(restPositions.length));
  let headlampIndex = 0;
  for (let i = 1; i < data.vertexCount; i++) {
    if (restPositions[i*3+1] >= restPositions[headlampIndex*3+1]) headlampIndex = i;
  }
  const clip = animated.animations[0]; mixer.clipAction(clip).reset().play();
  mixer.setTime(clip.duration * (mode === 'authored-running' ? 0.2 : 0.37));
  root.updateMatrixWorld(true); mesh.skeleton.update();
  return { data, headlampIndex, uvs:Float32Array.from(mesh.geometry.getAttribute('uv').array),
    bones: mesh.skeleton.boneMatrices, inverse: mesh.bindMatrixInverse.elements, world: mesh.matrixWorld.elements };
}

// Expected output comes from the independent production CPU implementation,
// not a second interpretation of the candidate's packed ABI.
export async function buildCharacterSkinningFixture(candidateRoot, mode = 'identity') {
  if (['authored-idle', 'authored-running', 'authored-jumping'].includes(mode)) {
    const { packCharacterGpuSkinStatic, packCharacterGpuSkinFrame, validateCharacterGpuSkinDispatch } = await import(
      pathToFileURL(resolve(candidateRoot, 'engine/character/gpu-skinning-packet.mjs')).href);
    const { data, bones, inverse, world, headlampIndex, uvs } = await authoredPose(mode);
    const count = data.vertexCount, boneCount = bones.length / 16;
    const staticPacket = packCharacterGpuSkinStatic(data, { revision: 1, boneCapacity: boneCount });
    const frame = packCharacterGpuSkinFrame({ revision: 1, boneMatrices: bones,
      bindMatrixInverse: Float32Array.from(inverse), matrixWorld: Float32Array.from(world),
      vertexCount: count, vertexCapacity: count, boneCount, boneCapacity: boneCount, staticPacket });
    validateCharacterGpuSkinDispatch(staticPacket, frame, count * 8);
    const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    // CPU uses original double model transforms: this also checks the f32 packing error.
    skinVertices(data, bones, inverse, world, positions, normals);
    const expected = [];
    for (let i = 0; i < count; i++) expected.push(...positions.subarray(i*3,i*3+3),0,...normals.subarray(i*3,i*3+3),0);
    const words = array => Array.from(new Uint32Array(array.buffer,array.byteOffset,array.byteLength/4));
    return { entry_point: 'characterSkin', absolute_tolerance: 1e-5, relative_tolerance: 1e-6,
      support_headlamp_index: headlampIndex,
      geometry_uvs: Array.from(uvs),
      cases: [{ name: mode, bindings: [Array.from(staticPacket.words), words(frame.boneMatrices), words(frame.params)],
        expected, dispatch: [Math.ceil(count / 64) + 1, 1, 1] }],
      scope: 'Full authored pose against CPU with original transforms; not reuse, game integration or FPS acceptance.' };
  }
  if (!['identity', 'threshold', 'normal-overflow', 'normal-underflow', 'zero-normal', 'active-bone'].includes(mode)) throw new Error('Unknown fixture mode');
  const { packCharacterGpuSkinStatic, packCharacterGpuSkinFrame } = await import(
    pathToFileURL(resolve(candidateRoot, 'engine/character/gpu-skinning-packet.mjs')).href);
  const identity = () => new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const data = { vertexCount: 2,
    bindPositions: new Float32Array(mode.startsWith('normal-') ? [0,0,0,0,0,0] : [.25,.5,.75,-1,2,-3]),
    bindNormals: new Float32Array(mode === 'zero-normal' ? [0,0,0,0,0,0] : [1,0,0,0,1,0]),
    skinIndices: new Uint16Array([0,0,0,0,mode === 'active-bone' ? 1 : 0,0,0,0]),
    skinWeights: new Float32Array([mode === 'threshold' ? Math.fround(1e-4) : 1,0,0,0,1,0,0,0]) };
  const bones = new Float32Array(32); bones.set(identity()); bones.set(identity(),16); bones[28]=.5;
  const bmi = identity(), world = identity();
  if (mode === 'normal-overflow') world[0]=world[5]=world[10]=Math.fround(1e20);
  if (mode === 'normal-underflow') world[0]=world[5]=world[10]=Math.fround(1e-20);
  const staticPacket = packCharacterGpuSkinStatic(data,{revision:1,boneCapacity:2});
  const frame = packCharacterGpuSkinFrame({revision:1,boneMatrices:bones,bindMatrixInverse:bmi,matrixWorld:world,
    vertexCount:2,boneCount:mode === 'active-bone' ? 1 : 2,vertexCapacity:2,boneCapacity:2,staticPacket});
  const positions = new Float32Array(6), normals = new Float32Array(6);
  skinVertices(data,bones,bmi,world,positions,normals);
  const expected = [];
  for(let i=0;i<2;i++) expected.push(...positions.subarray(i*3,i*3+3),0,...normals.subarray(i*3,i*3+3),0);
  const words = array => Array.from(new Uint32Array(array.buffer,array.byteOffset,array.byteLength/4));
  return { entry_point:'characterSkin',absolute_tolerance:1e-5,relative_tolerance:1e-6,
    cases:[{name:mode,bindings:[Array.from(staticPacket.words),words(frame.boneMatrices),words(frame.params)],expected,dispatch:[2,1,1]}],
    scope:'Tiny independent CPU oracle witnesses only; no real FBX, full pose, reuse, game integration or FPS acceptance.' };
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out,mode]=process.argv.slice(2);
  if(!root||!out) throw new Error('Usage: character-skinning-fixture.mjs candidateRoot fresh.json [mode]');
  writeFileSync(resolve(out),JSON.stringify(await buildCharacterSkinningFixture(root,mode)),{flag:'wx'});
}
