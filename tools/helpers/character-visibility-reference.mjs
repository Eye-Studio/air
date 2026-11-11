import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { JSDOM } from 'jsdom';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { prepareCharacterModel } from '../../engine/character/prepare-model.mjs';
import { prepareBindSkinData, skinVertices } from '../../engine/character/skinning.mjs';
import { createCharacterShadowBvh } from '../../engine/character/shadow-bvh.mjs';

/** Actual importer, skinning and shared full-mesh packet, not the legacy ray subset. */
export async function loadCharacterVisibilityPose(seconds = 0) {
  const dom = new JSDOM(), previous = { window: globalThis.window, document: globalThis.document };
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  dom.window.URL.createObjectURL = () => 'blob:offline-texture'; dom.window.URL.revokeObjectURL = () => {};
  let root, sourceAsset;
  try {
    const bytes = await readFile(new URL('../../assets/character/breathing-idle-mesh.fbx', import.meta.url));
    sourceAsset = { path: 'assets/character/breathing-idle-mesh.fbx', bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') };
    root = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  } finally {
    if (previous.window === undefined) delete globalThis.window; else globalThis.window = previous.window;
    if (previous.document === undefined) delete globalThis.document; else globalThis.document = previous.document;
    dom.window.close();
  }
  const mesh = prepareCharacterModel(root, 1.76), mixer = new THREE.AnimationMixer(root);
  assert.ok(root.animations.length > 0); mixer.clipAction(root.animations[0]).play(); mixer.setTime(seconds);
  root.updateMatrixWorld(true); mesh.skeleton.update();
  const skin = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
  const positions = new Float32Array(skin.vertexCount * 3), normals = new Float32Array(positions.length);
  skinVertices(skin, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements, mesh.matrixWorld.elements, positions, normals);
  const indices = Uint32Array.from(mesh.geometry.index.array), uvs = Float32Array.from(mesh.geometry.attributes.uv.array);
  const packet = createCharacterShadowBvh(positions, indices);
  const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.75, 3, 1]);
  packet.refit(positions, uvs, model);
  const world = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    world[i] = positions[i]; world[i + 1] = Math.fround(positions[i + 1] + model[13]); world[i + 2] = Math.fround(positions[i + 2] + model[14]);
  }
  return { positions: world, normals, indices, uvs, packet, seconds, sourceAsset, vertexCount: skin.vertexCount, triangleCount: indices.length / 3 };
}

/** Independent F64 brute oracle over original indexed topology, not BVH bounds/order. */
export function bruteCharacterRay({ positions, indices, uvs }, origin, direction) {
  let best = Infinity, triangle = -1, baryU = 0, baryV = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    const px = direction[1] * e2z - direction[2] * e2y, py = direction[2] * e2x - direction[0] * e2z, pz = direction[0] * e2y - direction[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-7) continue;
    const tx = origin[0] - positions[a], ty = origin[1] - positions[a + 1], tz = origin[2] - positions[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det; if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (direction[0] * qx + direction[1] * qy + direction[2] * qz) / det; if (v < 0 || u + v > 1) continue;
    const distance = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (distance > .001 && distance < best) { best = distance; triangle = t / 3; baryU = u; baryV = v; }
  }
  if (triangle < 0) return { distance: -1, uv: [0, 0], triangle: -1 };
  const uv = [0, 1].map(c => {
    const a = indices[triangle * 3] * 2 + c, b = indices[triangle * 3 + 1] * 2 + c, d = indices[triangle * 3 + 2] * 2 + c;
    return uvs[a] * (1 - baryU - baryV) + uvs[b] * baryU + uvs[d] * baryV;
  });
  return { distance: best, uv, triangle };
}

export function characterVisibilityRays() {
  const rays = new Float32Array(16 * 16 * 8);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const p = y * 16 + x, origin = [(x % 3 - 1) * .07, (y % 3 - 1) * .07, 0];
    const delta = [(x + .5) / 16 * 1.4 - .7 - origin[0], (1 - (y + .5) / 16) * 2 - 1 - origin[1], 3];
    const length = Math.hypot(...delta); rays.set([...origin, 0, ...delta.map(v => v / length), 0], p * 8);
  }
  return rays;
}
