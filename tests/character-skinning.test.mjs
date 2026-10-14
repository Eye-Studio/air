import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { prepareCharacterModel } from '../engine/character/prepare-model.mjs';
import { skinVertices as scalarOracle } from '../tools/fixtures/character-skinning-6c125ce.mjs';
import {
  prepareBindSkinData,
  skinVertices,
  maxSkinError,
  SKIN_WEIGHT_THRESHOLD,
} from '../engine/character/skinning.mjs';

function loadCharacterSources() {
  const dom = new JSDOM();
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  window.URL.createObjectURL = () => 'blob:offline-texture';
  window.URL.revokeObjectURL = () => {};
  const loader = new FBXLoader();
  return Object.fromEntries(Object.entries({idle:'breathing-idle-mesh.fbx',
    running:'running.fbx', jumping:'jumping.fbx'}).map(([name, file]) => {
    const bytes = readFileSync(new URL(`../assets/character/${file}`, import.meta.url));
    return [name, loader.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')];
  }));
}

/**
 * Exact copy of production bakeSkinnedFrame from baseline engine/character/index.js.
 * Uses THREE.Vector3 / Matrix4 (JS number / double intermediates), not Float32 scratch.
 */
function bakeSkinnedFrameOriginal(skinnedMesh, outPos, outNorm) {
  const _v = bakeSkinnedFrameOriginal._v;
  const _n = bakeSkinnedFrameOriginal._n;
  const _sk = bakeSkinnedFrameOriginal._sk;
  const _sn = bakeSkinnedFrameOriginal._sn;
  const _tb = bakeSkinnedFrameOriginal._tb;
  const _tn = bakeSkinnedFrameOriginal._tn;
  const _m = bakeSkinnedFrameOriginal._m;

  const geom = skinnedMesh.geometry;
  const posAttr = geom.attributes.position;
  const normAttr = geom.attributes.normal;
  const skinIndex = geom.attributes.skinIndex;
  const skinWeight = geom.attributes.skinWeight;
  const boneMatrices = skinnedMesh.skeleton.boneMatrices;
  const bindMatrix = skinnedMesh.bindMatrix;
  const bindMatrixInverse = skinnedMesh.bindMatrixInverse;

  skinnedMesh.skeleton.update();
  skinnedMesh.updateMatrixWorld(true);
  const mw = skinnedMesh.matrixWorld.elements;

  const count = posAttr.count;
  for (let i = 0; i < count; i++) {
    _v.fromBufferAttribute(posAttr, i).applyMatrix4(bindMatrix);
    _n.fromBufferAttribute(normAttr, i).applyMatrix4(bindMatrix).normalize();
    _sk.set(0, 0, 0);
    _sn.set(0, 0, 0);

    for (let j = 0; j < 4; j++) {
      const idx = skinIndex.getComponent(i, j);
      const w = skinWeight.getComponent(i, j);
      if (w < 1e-4) continue;
      _m.fromArray(boneMatrices, idx * 16);
      applyMat4ToPoint(_tb, _m.elements, _v.x, _v.y, _v.z);
      _sk.x += _tb.x * w;
      _sk.y += _tb.y * w;
      _sk.z += _tb.z * w;
      applyMat4ToDirection(_tn, _m.elements, _n.x, _n.y, _n.z);
      _sn.x += _tn.x * w;
      _sn.y += _tn.y * w;
      _sn.z += _tn.z * w;
    }

    applyMat4ToPoint(_tb, bindMatrixInverse.elements, _sk.x, _sk.y, _sk.z);
    applyMat4ToDirection(_tn, bindMatrixInverse.elements, _sn.x, _sn.y, _sn.z);
    _sn.normalize();

    applyMat4ToPoint(_tb, mw, _tb.x, _tb.y, _tb.z);
    applyMat4ToDirection(_tn, mw, _tn.x, _tn.y, _tn.z);
    const nLen = Math.hypot(_tn.x, _tn.y, _tn.z) || 1;
    _tn.x /= nLen;
    _tn.y /= nLen;
    _tn.z /= nLen;

    const o = i * 3;
    outPos[o] = _tb.x;
    outPos[o + 1] = _tb.y;
    outPos[o + 2] = _tb.z;
    outNorm[o] = _tn.x;
    outNorm[o + 1] = _tn.y;
    outNorm[o + 2] = _tn.z;
  }
}
bakeSkinnedFrameOriginal._v = new THREE.Vector3();
bakeSkinnedFrameOriginal._n = new THREE.Vector3();
bakeSkinnedFrameOriginal._sk = new THREE.Vector3();
bakeSkinnedFrameOriginal._sn = new THREE.Vector3();
bakeSkinnedFrameOriginal._tb = new THREE.Vector3();
bakeSkinnedFrameOriginal._tn = new THREE.Vector3();
bakeSkinnedFrameOriginal._m = new THREE.Matrix4();

function applyMat4ToPoint(out, m, x, y, z) {
  out.x = m[0] * x + m[4] * y + m[8] * z + m[12];
  out.y = m[1] * x + m[5] * y + m[9] * z + m[13];
  out.z = m[2] * x + m[6] * y + m[10] * z + m[14];
}

function applyMat4ToDirection(out, m, x, y, z) {
  out.x = m[0] * x + m[4] * y + m[8] * z;
  out.y = m[1] * x + m[5] * y + m[9] * z;
  out.z = m[2] * x + m[6] * y + m[10] * z;
}

/** play BEFORE setTime so mixer applies the clip at the requested time. */
function poseSkeleton(root, mesh, mixer, action, timeSec) {
  action.reset();
  action.play();
  mixer.setTime(timeSec);
  root.updateMatrixWorld(true);
  mesh.skeleton.update();
}

function assertOptimizedMatchesOriginal(label, mesh, skinData, maxPosTol, maxNormTol) {
  const n = skinData.vertexCount;
  const refPos = new Float32Array(n * 3);
  const refNorm = new Float32Array(n * 3);
  const optPos = new Float32Array(n * 3);
  const optNorm = new Float32Array(n * 3);

  bakeSkinnedFrameOriginal(mesh, refPos, refNorm);
  skinVertices(
    skinData,
    mesh.skeleton.boneMatrices,
    mesh.bindMatrixInverse.elements,
    mesh.matrixWorld.elements,
    optPos,
    optNorm,
  );
  const scalarPos = new Float32Array(n * 3);
  const scalarNorm = new Float32Array(n * 3);
  scalarOracle(skinData, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements,
    mesh.matrixWorld.elements, scalarPos, scalarNorm);
  assert.deepEqual(new Uint32Array(optPos.buffer), new Uint32Array(scalarPos.buffer), `${label}: position bits`);
  assert.deepEqual(new Uint32Array(optNorm.buffer), new Uint32Array(scalarNorm.buffer), `${label}: normal bits`);

  const { maxPos, maxNorm } = maxSkinError(refPos, refNorm, optPos, optNorm, n);
  assert.ok(maxPos <= maxPosTol, `${label} maxPos=${maxPos} tol=${maxPosTol}`);
  assert.ok(maxNorm <= maxNormTol, `${label} maxNorm=${maxNorm} tol=${maxNormTol}`);
  return { maxPos, maxNorm, refPos, refNorm };
}

function poseDistance(aPos, bPos, vertexCount) {
  let max = 0;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const d = Math.hypot(aPos[o] - bPos[o], aPos[o + 1] - bPos[o + 1], aPos[o + 2] - bPos[o + 2]);
    if (d > max) max = d;
  }
  return max;
}

test('skin helper matches exact original bake on deterministic TRS bone poses', () => {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
    0, 0, 1,
    0.5, 0.5, 0,
    -0.25, 0.75, 0.1,
  ]);
  const normals = new Float32Array([
    0, 0, 1,
    0, 1, 0,
    1, 0, 0,
    0, 0, -1,
    0.7071, 0.7071, 0,
    0, 0.6, 0.8,
  ]);
  const skinIndex = new Float32Array([
    0, 1, 0, 0,
    1, 2, 0, 0,
    0, 2, 1, 0,
    2, 0, 1, 0,
    0, 1, 2, 0,
    1, 0, 2, 0,
  ]);
  const skinWeight = new Float32Array([
    1, 0, 0, 0,
    0.6, 0.4, 0, 0,
    0.5, 0.3, 0.2, 0,
    0.25, 0.25, 0.5, 0,
    0.7, 0.2, 0.1, 0,
    0.333, 0.333, 0.334, 0,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));

  const bones = [new THREE.Bone(), new THREE.Bone(), new THREE.Bone()];
  bones[0].add(bones[1]);
  bones[1].add(bones[2]);
  bones[0].position.set(0, 0, 0);
  bones[1].position.set(0, 0.5, 0);
  bones[2].position.set(0, 0.5, 0);
  const root = new THREE.Group();
  root.add(bones[0]);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  root.add(mesh);
  const inverses = bones.map(() => new THREE.Matrix4());
  root.updateMatrixWorld(true);
  bones.forEach((bone, i) => inverses[i].copy(bone.matrixWorld).invert());
  mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());

  const skinData = prepareBindSkinData(geo, mesh.bindMatrix.elements);
  assert.equal(skinData.vertexCount, 6);
  assert.equal(SKIN_WEIGHT_THRESHOLD, 1e-4);

  const poses = [
    () => {
      bones[0].position.set(0.1, -0.05, 0.02);
      bones[0].rotation.set(0.2, -0.1, 0.05);
      bones[0].scale.set(1.05, 0.97, 1.02);
      bones[1].rotation.set(-0.4, 0.15, 0.1);
      bones[1].scale.set(1.1, 1, 0.9);
      bones[2].position.set(0.05, 0.4, -0.03);
      bones[2].rotation.set(0.3, 0.5, -0.2);
      bones[2].scale.set(0.95, 1.08, 1.01);
      mesh.position.set(1.5, -0.25, 0.75);
      mesh.rotation.set(0.1, 0.4, -0.05);
      mesh.scale.set(1.2, 0.85, 1.05);
    },
    () => {
      bones[0].position.set(-0.2, 0.3, 0.1);
      bones[0].quaternion.setFromEuler(new THREE.Euler(-0.5, 1.1, 0.3));
      bones[0].scale.set(0.8, 1.3, 0.9);
      bones[1].position.set(0.1, 0.2, 0.05);
      bones[1].quaternion.setFromEuler(new THREE.Euler(0.8, -0.4, 0.6));
      bones[1].scale.set(1.4, 0.7, 1.1);
      bones[2].quaternion.setFromEuler(new THREE.Euler(-1.2, 0.2, 0.9));
      bones[2].scale.set(1.25, 1.25, 0.6);
      mesh.position.set(-2, 1, 0.5);
      mesh.scale.set(0.5, 2, 0.75);
    },
  ];

  for (let p = 0; p < poses.length; p++) {
    poses[p]();
    root.updateMatrixWorld(true);
    mesh.skeleton.update();
    assertOptimizedMatchesOriginal(`deterministic pose ${p}`, mesh, skinData, 1e-6, 1e-6);
  }
});

test('skin helper matches exact original bake on actual FBX idle/run/jump poses', () => {
  const roots = loadCharacterSources();
  const root = roots.idle;
  const mesh = prepareCharacterModel(root, 1.76);
  // Bind prep after prepareCharacterModel (root scale/rotate/foot + weld/normals).
  const skinData = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
  assert.ok(skinData.vertexCount > 1000, `real topology vertexCount=${skinData.vertexCount}`);
  assert.ok(mesh.geometry.index, 'real FBX mesh should retain index topology');

  const n = skinData.vertexCount;
  const bindPos = new Float32Array(n * 3);
  const bindNorm = new Float32Array(n * 3);
  root.updateMatrixWorld(true);
  mesh.skeleton.update();
  bakeSkinnedFrameOriginal(mesh, bindPos, bindNorm);

  const mixer = new THREE.AnimationMixer(root);
  const clips = [
    ['idle', roots.idle.animations[0], [0, 0.37, 0.81]],
    ['running', roots.running.animations[0], [0.25, 0.62]],
    ['jumping', roots.jumping.animations[0], [0.15, 0.55]],
  ];

  const clipSnapshots = [];
  let worstPos = 0;
  let worstNorm = 0;
  let prevAction = null;
  for (const [name, clip, fractions] of clips) {
    assert.ok(clip, `${name} clip`);
    if (prevAction) prevAction.stop();
    const action = mixer.clipAction(clip);
    prevAction = action;
    for (const fraction of fractions) {
      poseSkeleton(root, mesh, mixer, action, clip.duration * fraction);
      const { maxPos, maxNorm, refPos } = assertOptimizedMatchesOriginal(
        `${name}@${fraction}`,
        mesh,
        skinData,
        1e-5,
        1e-5,
      );
      worstPos = Math.max(worstPos, maxPos);
      worstNorm = Math.max(worstNorm, maxNorm);

      const vsBind = poseDistance(refPos, bindPos, n);
      assert.ok(
        vsBind > 1e-3,
        `${name}@${fraction} must differ from bind pose (dist=${vsBind})`,
      );
      clipSnapshots.push({ name, fraction, pos: Float32Array.from(refPos) });
    }
  }

  const idle = clipSnapshots.find((s) => s.name === 'idle' && s.fraction === 0.37);
  const run = clipSnapshots.find((s) => s.name === 'running' && s.fraction === 0.25);
  const jump = clipSnapshots.find((s) => s.name === 'jumping' && s.fraction === 0.15);
  assert.ok(idle && run && jump, 'missing clip snapshots');
  assert.ok(poseDistance(idle.pos, run.pos, n) > 1e-2, 'idle vs running must be non-identical');
  assert.ok(poseDistance(idle.pos, jump.pos, n) > 1e-2, 'idle vs jumping must be non-identical');
  assert.ok(poseDistance(run.pos, jump.pos, n) > 1e-2, 'running vs jumping must be non-identical');

  assert.ok(worstPos < 1e-5, `worstPos=${worstPos}`);
  assert.ok(worstNorm < 1e-5, `worstNorm=${worstNorm}`);
});

test('index.js bake path uses prepared skin helper after alignment, no nested skeleton update', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
  assert.match(src, /prepareBindSkinData/);
  assert.match(src, /skinVertices/);
  assert.match(src, /from '\.\/skinning\.mjs'/);
  assert.match(src, /alignModelFeetToGround\(modelRoot, skinnedMesh\);\s*\n\s*const skinData = prepareBindSkinData/);
  assert.doesNotMatch(src, /skeleton\.update\(\);\s*\n\s*skinnedMesh\.updateMatrixWorld/);
  assert.match(src, /Caller must already run modelRoot\.updateMatrixWorld/);
  assert.doesNotMatch(src, /skinVerticesReference/);
});
