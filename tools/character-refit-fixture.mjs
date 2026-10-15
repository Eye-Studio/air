import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan, validateCharacterShadowGpuDispatch } from '../engine/character/shadow-gpu-plan.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const negativeZeros = values => Array.from(values.keys()).filter(i => Object.is(values[i], -0));

export function makeRefitFixture(positions, indices, uvs, samples) {
  const packet = createCharacterShadowBvh(positions, indices);
  packet.refit(positions, uvs, identity());
  const vertexCount = positions.length / 3;
  const plan = createCharacterShadowGpuPlan(packet, indices, vertexCount);
  const cases = [];
  for (const sample of samples) {
    const pose = new Float32Array(vertexCount * 5);
    pose.set(sample.positions);
    pose.set(sample.uvs ?? uvs, vertexCount * 3);
    const model = sample.model ?? identity();
    validateCharacterShadowGpuDispatch(plan, {
      pose, model, outputBaseFloats: 192, outputFloatCapacity: 192 + packet.data.length + 64,
    });
    if (!sample.expectStatus) packet.refit(sample.positions, sample.uvs ?? uvs, model);
    cases.push({ name: sample.name, pose: Array.from(pose), model: Array.from(model),
      expected: Array.from(packet.data), expectStatus: sample.expectStatus ?? 0,
      negativeZeroPose: negativeZeros(pose), negativeZeroExpected: negativeZeros(packet.data) });
  }
  return { vertexCount, triangleCount: plan.triCount, nodeCount: plan.nodeCount,
    metadata: Array.from(plan.metadata), topology: Array.from(plan.topology), levels: plan.levels, cases };
}

export function makeSmallRefitFixture() {
  // Non-power-of-two dispatch, separated triangles and changing UVs exercise tails and reuse.
  const positions = new Float32Array(129 * 9);
  const uvs = new Float32Array(129 * 6);
  const indices = Uint32Array.from({ length: 129 * 3 }, (_, i) => i);
  for (let t = 0; t < 129; t++) {
    positions.set([t * 0.01, 0, 0, t * 0.01 + 0.005, 0.1, 0, t * 0.01, 0, 0.02], t * 9);
    uvs.set([0, 0, 1, 0, 0, 1], t * 6);
  }
  uvs.set([-0, -0.25, 1.5, 0, 0, 1], 0);
  const moved = Float32Array.from(positions, (x, i) => x + (i % 3 === 1 ? 0.03125 : 0));
  const changedUvs = Float32Array.from(uvs, x => x * 0.5 + 0.125);
  const model = identity(); model[0] = 0.8; model[2] = 0.6; model[8] = -0.6; model[10] = 0.8;
  model[12] = 128.25; model[13] = -3; model[14] = 512;
  const overflow = positions.slice(); overflow[0] = 1e30;
  const overflowModel = identity(); overflowModel[0] = 1e30;
  return makeRefitFixture(positions, indices, uvs, [
    { name: 'identity-partial', positions },
    { name: 'rotated-translated-uv-update', positions: moved, uvs: changedUvs, model },
    { name: 'finite-input-transform-overflow', positions: overflow, model: overflowModel, expectStatus: 1 },
    { name: 'recovered-original', positions },
  ]);
}

export async function makeAuthoredRefitFixture() {
  const { AnimationMixer } = await import('three');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { JSDOM } = await import('jsdom');
  const { prepareCharacterModel } = await import('../engine/character/prepare-model.mjs');
  const { prepareBindSkinData, skinVertices } = await import('../engine/character/skinning.mjs');
  const dom = new JSDOM();
  const priorWindow = globalThis.window, priorDocument = globalThis.document;
  const roots = {};
  try {
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    dom.window.URL.createObjectURL = () => 'blob:offline-texture';
    dom.window.URL.revokeObjectURL = () => {};
    const loader = new FBXLoader();
    for (const [name, file] of Object.entries({
      idle: 'breathing-idle-mesh.fbx', running: 'running.fbx', jumping: 'jumping.fbx',
    })) {
      const bytes = readFileSync(new URL(`../assets/character/${file}`, import.meta.url));
      roots[name] = loader.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    }
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
    if (priorDocument === undefined) delete globalThis.document;
    else globalThis.document = priorDocument;
    dom.window.close();
  }
  const root = roots.idle;
  const mesh = prepareCharacterModel(root, 1.76);
  const skin = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
  const mixer = new AnimationMixer(root);
  const samples = [];
  for (const [name, fraction] of [['idle', 0.37], ['running', 0.2], ['jumping', 0.4], ['idle', 0.37]]) {
    mixer.stopAllAction();
    const clip = roots[name].animations[0];
    mixer.clipAction(clip).reset().play();
    mixer.setTime(clip.duration * fraction);
    root.updateMatrixWorld(true); mesh.skeleton.update();
    const positions = new Float32Array(skin.vertexCount * 3);
    skinVertices(skin, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements,
      mesh.matrixWorld.elements, positions, new Float32Array(positions.length));
    samples.push({ name: `${name}-${samples.length}`, positions });
  }
  const uvs = Float32Array.from(mesh.geometry.attributes.uv.array);
  const indices = Uint32Array.from(mesh.geometry.index.array);
  if (indices.length / 3 !== 94800) throw new Error('Authored full mesh changed; update reviewed fixture contract');
  const model = identity();
  model[0] = Math.cos(0.7); model[2] = -Math.sin(0.7);
  model[8] = Math.sin(0.7); model[10] = Math.cos(0.7);
  model[12] = 128.25; model[13] = 3.5; model[14] = -256.75;
  samples.push({ name: 'running-rotated-local-frame', positions: samples[1].positions, model });
  return makeRefitFixture(samples[0].positions, indices, uvs, samples);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = resolve(process.argv[2] ?? '.air-agents/character-refit-small.json');
  const fixture = process.argv.includes('--authored') ? await makeAuthoredRefitFixture() : makeSmallRefitFixture();
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/character-shadow-refit.js', import.meta.url), 'utf8'), context);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(fixture));
  writeFileSync(`${output}.wgsl`, context.window.EngineCharacterShadowRefitShaders.source);
  console.log(JSON.stringify({ output, vertices: fixture.vertexCount, triangles: fixture.triangleCount,
    nodes: fixture.nodeCount, levels: fixture.levels.length, cases: fixture.cases.map(c => c.name) }));
}
