import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { prepareCharacterModel } from './prepare-model.mjs';
import { prepareBindSkinData, skinVertices } from './skinning.mjs';
import { createCharacterShadowBvh } from './shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from './shadow-gpu-plan.mjs';
import {
  createCharacterLodRenderState,
  createOptionalRasterLodAttachOwner,
  estimateProjectedCharacterHeightPx,
  loadRasterLodPackage,
  resolveCharacterRasterLodAdmission,
} from './lod-render-state.mjs';
import materialTextures from './material-textures.json' with { type: 'json' };
import {browserStaticAssets} from '../assets/browser-static-assets.mjs';

const ASSET_BASE = 'assets/character/';
const TEXTURE_DIR = `${ASSET_BASE}textures/`;
const MESH_FILE = `${ASSET_BASE}breathing-idle-mesh.fbx`;
const SUIT_COLOR_MAP = `${TEXTURE_DIR}${materialTextures.color}`;
const SUIT_NORMAL_MAP = `${TEXTURE_DIR}${materialTextures.normal}`;
const SUIT_MATERIAL_MASK = `${TEXTURE_DIR}${materialTextures.metallic}`;
const SUIT_ROUGHNESS_MAP = `${TEXTURE_DIR}${materialTextures.roughness}`;
const ANIM_FILES = {
  idle: MESH_FILE,
  running: `${ASSET_BASE}running.fbx`,
  running2: `${ASSET_BASE}running-2.fbx`,
  jumping: `${ASSET_BASE}jumping.fbx`,
  runningJump: `${ASSET_BASE}jump-run.fbx`,
  falling: `${ASSET_BASE}falling.fbx`,
};

const TARGET_HEIGHT = window.EnginePlayer?.HEIGHT ?? 1.78;
const HITBOX_RADIUS = window.EnginePlayer?.COLLISION_RADIUS ?? 0.36;
const CHARACTER_BUILD = '2026-07-09t';
const FOOT_GROUND_SINK = 0.02;
const WALK_ENTER_SPEED = 0.45;
const WALK_EXIT_SPEED = 0.12;
const RUNNING2_TIME_SCALE = 1.08;
const FADE_SEC = 0.12;
const WALK_SPEED = window.EnginePlayer?.SPEED_WALK ?? (10 / 3.6);
const SHADOW_CAPSULE_SEGMENTS = [
  ['mixamorigHips', 'mixamorigSpine', 0.072],
  ['mixamorigSpine', 'mixamorigSpine1', 0.070],
  ['mixamorigSpine1', 'mixamorigSpine2', 0.068],
  ['mixamorigSpine2', 'mixamorigNeck', 0.062],
  ['mixamorigNeck', 'mixamorigHead', 0.084],
  ['mixamorigLeftShoulder', 'mixamorigRightShoulder', 0.054],
  ['mixamorigLeftUpLeg', 'mixamorigRightUpLeg', 0.058],
  ['mixamorigHips', 'mixamorigLeftUpLeg', 0.048],
  ['mixamorigHips', 'mixamorigRightUpLeg', 0.048],
  ['mixamorigLeftShoulder', 'mixamorigLeftArm', 0.040],
  ['mixamorigLeftArm', 'mixamorigLeftForeArm', 0.034],
  ['mixamorigLeftForeArm', 'mixamorigLeftHand', 0.028],
  ['mixamorigRightShoulder', 'mixamorigRightArm', 0.040],
  ['mixamorigRightArm', 'mixamorigRightForeArm', 0.034],
  ['mixamorigRightForeArm', 'mixamorigRightHand', 0.028],
  ['mixamorigLeftUpLeg', 'mixamorigLeftLeg', 0.046],
  ['mixamorigLeftLeg', 'mixamorigLeftFoot', 0.038],
  ['mixamorigLeftFoot', 'mixamorigLeftToeBase', 0.030],
  ['mixamorigRightUpLeg', 'mixamorigRightLeg', 0.046],
  ['mixamorigRightLeg', 'mixamorigRightFoot', 0.038],
  ['mixamorigRightFoot', 'mixamorigRightToeBase', 0.030],
];

const _v = new THREE.Vector3();
const _sk = new THREE.Vector3();
const _tb = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _boneA = new THREE.Vector3();
const _boneB = new THREE.Vector3();

function applyMat4ToPoint(out, m, x, y, z) {
  out.x = m[0] * x + m[4] * y + m[8] * z + m[12];
  out.y = m[1] * x + m[5] * y + m[9] * z + m[13];
  out.z = m[2] * x + m[6] * y + m[10] * z + m[14];
}

/** Exact original foot align: runs before bind-skin precomputation. */
function alignModelFeetToGround(modelRoot, skinnedMesh) {
  modelRoot.updateMatrixWorld(true);
  skinnedMesh.skeleton.update();
  const posAttr = skinnedMesh.geometry.attributes.position;
  const skinIndex = skinnedMesh.geometry.attributes.skinIndex;
  const skinWeight = skinnedMesh.geometry.attributes.skinWeight;
  const bindMatrix = skinnedMesh.bindMatrix;
  const bindMatrixInverse = skinnedMesh.bindMatrixInverse;
  const boneMatrices = skinnedMesh.skeleton.boneMatrices;
  let minY = Infinity;
  for (let i = 0; i < posAttr.count; i++) {
    _v.fromBufferAttribute(posAttr, i).applyMatrix4(bindMatrix);
    _sk.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const idx = skinIndex.getComponent(i, j);
      const w = skinWeight.getComponent(i, j);
      if (w < 1e-4) continue;
      _m.fromArray(boneMatrices, idx * 16);
      applyMat4ToPoint(_tb, _m.elements, _v.x, _v.y, _v.z);
      _sk.x += _tb.x * w;
      _sk.y += _tb.y * w;
      _sk.z += _tb.z * w;
    }
    applyMat4ToPoint(_tb, bindMatrixInverse.elements, _sk.x, _sk.y, _sk.z);
    applyMat4ToPoint(_tb, skinnedMesh.matrixWorld.elements, _tb.x, _tb.y, _tb.z);
    minY = Math.min(minY, _tb.y);
  }
  if (Number.isFinite(minY)) {
    modelRoot.position.y -= minY;
    modelRoot.updateMatrixWorld(true);
  }
}

function pickClip(object, preferredNames = []) {
  const clips = object.animations || [];
  if (clips.length === 0) return null;
  for (const name of preferredNames) {
    const found = clips.find((clip) => clip.name.toLowerCase().includes(name.toLowerCase()));
    if (found) return found;
  }
  return clips[0];
}

const modelBytes=browserStaticAssets;
async function loadFbx(loader, url) {
  const requestURL=loader.manager.resolveURL((loader.path||'')+url);
  loader.manager.itemStart(requestURL);
  try {
    const bytes=await modelBytes.load(requestURL,{headers:loader.requestHeader,credentials:loader.withCredentials?'include':undefined});
    return loader.parse(bytes,loader.resourcePath||loader.path||THREE.LoaderUtils.extractUrlBase(url));
  } catch(error) {
    loader.manager.itemError(requestURL);throw error;
  } finally { loader.manager.itemEnd(requestURL); }
}

let locomotionMode = 'idle';

function resolveAnimState({
  isGrounded,
  hasMoveInput,
  isSprinting,
  verticalSpeed,
  horizontalSpeed,
  jumpBoostActive,
  airTime,
}) {
  if (!isGrounded) {
    locomotionMode = 'idle';
    if (jumpBoostActive && hasMoveInput && horizontalSpeed > 1.2) return 'runningJump';
    if (airTime < 0.4 || verticalSpeed > 0.15) return 'jumping';
    if (airTime > 0.55 && verticalSpeed < 0.5) return 'falling';
    if (verticalSpeed < -1.5) return 'falling';
    return 'jumping';
  }
  if (locomotionMode === 'idle') {
    if (hasMoveInput && horizontalSpeed > WALK_ENTER_SPEED) {
      locomotionMode = isSprinting ? 'running2' : 'running';
    }
  } else if (!hasMoveInput || horizontalSpeed < WALK_EXIT_SPEED) {
    locomotionMode = 'idle';
  } else if (isSprinting) {
    locomotionMode = 'running2';
  } else {
    locomotionMode = 'running';
  }
  return locomotionMode;
}

function dot3(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
function len(v) { return Math.hypot(v.x, v.y, v.z); }
function normalize(v) {
  const l = len(v) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
function subScaled(v, axis, s) {
  return { x: v.x - axis.x * s, y: v.y - axis.y * s, z: v.z - axis.z * s };
}
function projectOnPlane(v, axis) {
  const n = normalize(axis);
  return subScaled(v, n, dot3(v, n));
}

function pointRotatedOffset(px, py, pz, right, up, forward) {
  // Matches model columns [right, up, -forward]: local -Z faces intent forward.
  return {
    x: right.x * px + up.x * py - forward.x * pz,
    y: right.y * px + up.y * py - forward.y * pz,
    z: right.z * px + up.z * py - forward.z * pz,
  };
}

function transformPointMat4(m, x, y, z) {
  return {
    x: m[0] * x + m[4] * y + m[8] * z + m[12],
    y: m[1] * x + m[5] * y + m[9] * z + m[13],
    z: m[2] * x + m[6] * y + m[10] * z + m[14],
  };
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function heightAlongAxis(x, y, z, axis) {
  return x * axis.x + y * axis.y + z * axis.z;
}

function snapModelMatrixFeetUpOnly(modelMatrix, positions, vertexCount, targetFootHeight, up) {
  // Project the transform once rather than allocating a world point per vertex.
  const hx = modelMatrix[0] * up.x + modelMatrix[1] * up.y + modelMatrix[2] * up.z;
  const hy = modelMatrix[4] * up.x + modelMatrix[5] * up.y + modelMatrix[6] * up.z;
  const hz = modelMatrix[8] * up.x + modelMatrix[9] * up.y + modelMatrix[10] * up.z;
  const ht = modelMatrix[12] * up.x + modelMatrix[13] * up.y + modelMatrix[14] * up.z;
  let minH = Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const h = hx * positions[o] + hy * positions[o + 1] + hz * positions[o + 2] + ht;
    minH = Math.min(minH, h);
  }
  if (!Number.isFinite(minH)) return;
  const delta = targetFootHeight - minH;
  if (delta <= 0) return;
  modelMatrix[12] += up.x * delta;
  modelMatrix[13] += up.y * delta;
  modelMatrix[14] += up.z * delta;
}

/**
 * Bake posed mesh into world-space buffers.
 * Caller must already run modelRoot.updateMatrixWorld(true) then skeleton.update().
 */
function bakeSkinnedFrame(skinnedMesh, skinData, outPos, outNorm) {
  return skinVertices(
    skinData,
    skinnedMesh.skeleton.boneMatrices,
    skinnedMesh.bindMatrixInverse.elements,
    skinnedMesh.matrixWorld.elements,
    outPos,
    outNorm,
    undefined,
    true,
  );
}

function measureBoundsY(positions, vertexCount) {
  const ys = new Float32Array(vertexCount);
  let exactMinY = Infinity;
  let exactMaxY = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const y = positions[i * 3 + 1];
    ys[i] = y;
    exactMinY = Math.min(exactMinY, y);
    exactMaxY = Math.max(exactMaxY, y);
  }
  ys.sort();
  const lo = Math.min(vertexCount - 1, Math.floor(vertexCount * 0.005));
  const hi = Math.min(vertexCount - 1, Math.floor(vertexCount * 0.995));
  const minY = ys[lo];
  const maxY = ys[hi];
  const height = Math.max(maxY - minY, 1e-4);
  return { minY, maxY, height, exactMinY, exactMaxY };
}

function measureMeshProfile(positions, vertexCount) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const z = positions[i * 3 + 2];
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  const { minY, maxY, height } = measureBoundsY(positions, vertexCount);
  const modelCenterBaked = {
    x: (minX + maxX) * 0.5,
    y: minY + height * 0.5,
    z: (minZ + maxZ) * 0.5,
  };

  return { height, collisionRadius: height * 0.5, modelCenterBaked, minY, maxY };
}

async function createCharacterSystem() {
  const {
    createMat4Identity,
    mat4FromBasisTranslation,
    mat4ViewProjRayMatch,
    characterFacingBasis,
    turnCharacterDirection,
  } = window.EngineCharacterMath;

  console.info(`Character build ${CHARACTER_BUILD}`);

  const loader = new FBXLoader();
  loader.setResourcePath(TEXTURE_DIR);
  loader.manager.setURLModifier((url) => {
    const file = url.split('/').pop().split('\\').pop();
    if (/\.(png|jpg|jpeg)$/i.test(file)) return `${TEXTURE_DIR}${file}`;
    return url;
  });
  const meshObject = await loadFbx(loader, MESH_FILE);
  const modelRoot = meshObject;
  const skinnedMesh = prepareCharacterModel(modelRoot, TARGET_HEIGHT);

  const texLoader = new THREE.TextureLoader();
  const suitTexture=async url=>{
    const blob=await browserStaticAssets.loadBlob(url);
    const local=URL.createObjectURL(blob);
    try{return await texLoader.loadAsync(local);}finally{URL.revokeObjectURL(local);}
  };
  const [colorMap, normalMap, metallicMap, roughnessMap] = await Promise.all([
    suitTexture(SUIT_COLOR_MAP),
    suitTexture(SUIT_NORMAL_MAP),
    suitTexture(SUIT_MATERIAL_MASK),
    suitTexture(SUIT_ROUGHNESS_MAP),
  ]);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.flipY = materialTextures.flipY;
  for (const tex of [normalMap, metallicMap, roughnessMap]) {
    tex.colorSpace = THREE.NoColorSpace;
    tex.flipY = materialTextures.flipY;
  }
  const materials = Array.isArray(skinnedMesh.material) ? skinnedMesh.material : [skinnedMesh.material];
  for (const mat of materials) {
    if (!mat) continue;
    mat.map = colorMap;
    mat.normalMap = normalMap;
    mat.metalnessMap = metallicMap;
    mat.roughnessMap = roughnessMap;
  }

  const vertexCount = skinnedMesh.geometry.attributes.position.count;
  const positions = new Float32Array(vertexCount * 3);
  let rasterBounds = null;
  let shadowBvh = null;
  let shadowGpuPlan = null;
  const prevPositions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvAttr = skinnedMesh.geometry.attributes.uv;
  const uvs = new Float32Array(vertexCount * 2);
  if (uvAttr) {
    for (let i = 0; i < vertexCount; i++) {
      uvs[i * 2] = uvAttr.getX(i);
      uvs[i * 2 + 1] = uvAttr.getY(i);
    }
  }

  const geom = skinnedMesh.geometry;
  const indices = geom.index
    ? new Uint32Array(geom.index.array)
    : Uint32Array.from({ length: vertexCount }, (_, i) => i);
  const skeletonBones = skinnedMesh.skeleton.bones || [];
  const bonesByName = new Map(skeletonBones.map((bone) => [bone.name, bone]));
  const shadowCapsuleData = new Float32Array(SHADOW_CAPSULE_SEGMENTS.length * 8);
  let shadowCapsuleCount = 0;

  console.info('Character mesh', {
    verts: vertexCount,
    tris: Math.floor(indices.length / 3),
  });

  const mixer = new THREE.AnimationMixer(modelRoot);
  const actions = {};
  const clipEntries = [
    ['idle', ANIM_FILES.idle, ['idle', 'breath']],
    ['running', ANIM_FILES.running, ['run']],
    ['running2', ANIM_FILES.running2, ['run']],
    ['jumping', ANIM_FILES.jumping, ['jump']],
    ['runningJump', ANIM_FILES.runningJump, ['jump run', 'jump', 'run']],
    ['falling', ANIM_FILES.falling, ['fall']],
  ];

  for (const [key, url, names] of clipEntries) {
    const object = url === MESH_FILE ? meshObject : await loadFbx(loader, url);
    const clip = pickClip(object, names);
    if (!clip) {
      console.warn(`Character: no animation clip in ${url}`);
      continue;
    }
    actions[key] = mixer.clipAction(clip);
    actions[key].setLoop(THREE.LoopRepeat, Infinity);
    if (key === 'running2') actions[key].setEffectiveTimeScale(RUNNING2_TIME_SCALE);
    if (key === 'running') actions[key].setEffectiveTimeScale(1.0);
    console.info(`Character clip ${key}: ${clip.name} (${clip.duration.toFixed(2)}s)`);
  }

  let currentState = 'idle';
  let currentAction = actions.idle || null;
  let visualForward = null;
  if (currentAction) currentAction.play();

  if (currentAction) {
    mixer.update(0);
    modelRoot.updateMatrixWorld(true);
    skinnedMesh.skeleton.update();
  }

  // Foot/root alignment mutates modelRoot; bind prep must follow all of those mutations
  // and prepareCharacterModel's geometry weld/normal rebuild.
  alignModelFeetToGround(modelRoot, skinnedMesh);
  const skinData = prepareBindSkinData(skinnedMesh.geometry, skinnedMesh.bindMatrix.elements);

  function remeasureProfile() {
    alignModelFeetToGround(modelRoot, skinnedMesh);
    modelRoot.updateMatrixWorld(true);
    skinnedMesh.skeleton.update();
    rasterBounds = bakeSkinnedFrame(skinnedMesh, skinData, positions, normals);
    physicsProfile = measureMeshProfile(positions, vertexCount);
  }

  modelRoot.updateMatrixWorld(true);
  skinnedMesh.skeleton.update();
  rasterBounds = bakeSkinnedFrame(skinnedMesh, skinData, positions, normals);
  let physicsProfile = measureMeshProfile(positions, vertexCount);
  console.info('Character physics profile', physicsProfile);

  function syncHitboxRadiusImpl(radius) {
    physicsProfile.collisionRadius = radius;
    console.info('Character hitbox synced', {
      build: CHARACTER_BUILD,
      radius,
      height: physicsProfile.height,
      modelRootScale: modelRoot.scale.x,
      minY: physicsProfile.minY,
      maxY: physicsProfile.maxY,
      centerY: physicsProfile.modelCenterBaked.y,
    });
  }

  syncHitboxRadiusImpl(HITBOX_RADIUS);

  // Select once from the rest pose; do not hop between vertices during animation.
  let headlampVertex = 0;
  for (let i = 1; i < vertexCount; i++) {
    if (positions[i * 3 + 1] >= positions[headlampVertex * 3 + 1]) headlampVertex = i;
  }

  let jumpBoostTimer = 0;
  let airTime = 0;
  let prevMoveSpeed = 0;
  let shadowSphere = null;
  let shadowCapsules = null;
  let shadowPlanePoint = { x: 0, y: 0, z: 0 };
  let lightingAnchor = { x: 0, y: 0, z: 0 };

  const modelMatrix = new Float32Array(16);
  const prevModelMatrix = new Float32Array(16);
  const viewProjMatrix = new Float32Array(16);
  const prevViewProjMatrix = new Float32Array(16);
  createMat4Identity(prevModelMatrix);
  createMat4Identity(prevViewProjMatrix);
  prevPositions.set(positions);

  function buildViewProjForView(out, view) {
    const basis = view.renderBasis || {
      right: view.camRight || { x: 1, y: 0, z: 0 },
      up: view.camUp || { x: 0, y: 1, z: 0 },
      forward: view.camForward || { x: 0, y: 0, z: -1 },
    };
    const width = Math.max(1, view.width ?? view.resolutionWidth ?? 1);
    const height = Math.max(1, view.height ?? view.resolutionHeight ?? 1);
    const fov = view.fov ?? 60;
    // Browser primary rays flip screen Y; match that host convention (ySign=+1).
    mat4ViewProjRayMatch(out, basis.right, basis.up, basis.forward, fov, width / height, 1);
    return out;
  }

  const meshTextures = {
    color: SUIT_COLOR_MAP,
    normal: SUIT_NORMAL_MAP,
    metallic: SUIT_MATERIAL_MASK,
    roughness: SUIT_ROUGHNESS_MAP,
  };
  let rasterLodEnabled = false;
  let rasterLodState = null;
  let rasterDrawPacket = null;
  let rasterSelectionPacket = null;
  const optionalLodAttach = createOptionalRasterLodAttachOwner();

  function clearRasterLodOwner() {
    rasterLodEnabled = false;
    rasterLodState = null;
    rasterDrawPacket = null;
    rasterSelectionPacket = null;
  }

  function resolveRasterLodAdmission(options = {}) {
    return resolveCharacterRasterLodAdmission({
      hostname: options.hostname ?? globalThis.location?.hostname,
      search: options.search ?? globalThis.location?.search,
      packageMarker: options.packageMarker,
      globalObject: options.globalObject ?? globalThis,
    });
  }

  function liveRigIdentity() {
    return {
      boneCount: skeletonBones.length,
      vertexCount,
      triangleCount: Math.floor(indices.length / 3),
      bindMatrix: skinnedMesh.bindMatrix.elements,
      bindMatrixInverse: skinnedMesh.bindMatrixInverse.elements,
    };
  }

  function activeRasterStreams() {
    if (rasterDrawPacket?.skipDraw) {
      return {
        positions,
        prevPositions,
        normals,
        uvs,
        indexCount: 0,
        skipDraw: true,
        lodLevel: rasterDrawPacket.level,
      };
    }
    if (rasterDrawPacket && rasterDrawPacket.level !== 'full') {
      return {
        positions: rasterDrawPacket.positions,
        prevPositions: rasterDrawPacket.prevPositions,
        normals: rasterDrawPacket.normals,
        uvs: rasterDrawPacket.uvs,
        indexCount: rasterDrawPacket.indexCount,
        skipDraw: false,
        lodLevel: rasterDrawPacket.level,
      };
    }
    return {
      positions,
      prevPositions,
      normals,
      uvs,
      indexCount: indices.length,
      skipDraw: false,
      lodLevel: 'full',
    };
  }

  // Shared production helper (also covered by motion-view-rendering tests).
  const viewMotionApi = window.EngineMotionHistory.createCharacterViewMotion({
    getModelMatrix: () => modelMatrix,
    getPositions: () => activeRasterStreams().positions,
    getPrevPositions: () => activeRasterStreams().prevPositions,
    getNormals: () => activeRasterStreams().normals,
    getUvs: () => activeRasterStreams().uvs,
    getIndexCount: () => activeRasterStreams().indexCount,
    getBounds: () => rasterBounds,
    buildViewProj: buildViewProjForView,
  });

  let previewAnimation = null;

  function playState(nextState) {
    if (!actions[nextState] || currentState === nextState) return;
    const nextAction = actions[nextState];
    const prevAction = currentAction;
    nextAction.setEffectiveTimeScale(nextState === 'running2' ? RUNNING2_TIME_SCALE : 1.0);
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1);
    nextAction.play();
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, FADE_SEC, false);
    }
    currentAction = nextAction;
    currentState = nextState;
  }

  return {
    ready: true,
    hidePlayerSphere: true,
    get meshUpload() {
      if (rasterLodState?.enabled) {
        return rasterLodState.getRasterMeshUpload(meshTextures);
      }
      return {
        indices,
        indexCount: indices.length,
        vertexCount,
        uvs,
        staticUvs: true,
        textures: meshTextures,
        lodLevel: 'full',
      };
    },
    get rasterLodEnabled() {
      return rasterLodEnabled;
    },
    getRasterLodStatus() {
      if (!rasterLodState) {
        return { enabled: false, selectedLevel: 'full', uploadedLevel: 'full', meshUploadDirty: false };
      }
      return {
        enabled: rasterLodState.enabled,
        selectedLevel: rasterLodState.selectedLevel,
        uploadedLevel: rasterLodState.uploadedLevel,
        meshUploadDirty: rasterLodState.meshUploadDirty,
        readiness: rasterLodState.readiness,
      };
    },
    /** Shared admission (ordinary packaged vs loopback QA); app must not mirror rules. */
    resolveRasterLodAdmission,
    /**
     * Cancel owned optional-package IO. Prevents stale commits after scene exit
     * or a superseded attach. Does not tear down an already-committed package.
     */
    cancelOptionalRasterLodPackage() {
      optionalLodAttach.cancel('scene-exit');
    },
    /**
     * Optional sidecar via loader + FBX rig identity gate.
     * Ordinary packaged hosts schedule after first scene present; loopback QA
     * may await for deterministic setup. Missing/mismatch/stale stays full.
     */
    async attachOptionalRasterLodPackage(options = {}) {
      const admission = resolveRasterLodAdmission(options);
      if (!admission.admitted) {
        clearRasterLodOwner();
        return { ok: false, issues: Object.freeze(['not-admitted']), mode: admission.mode };
      }
      const baseUrl = options.baseUrl !== undefined ? options.baseUrl : admission.baseUrl;
      const packageUrl = options.packageUrl !== undefined ? options.packageUrl : admission.packageUrl;
      const externalSignal = options.signal;
      const gate = await optionalLodAttach.run(async ({ signal, isLive }) => {
        const onExternalAbort = () => {
          try { optionalLodAttach.cancel('external-abort'); } catch { /* ignore */ }
        };
        if (externalSignal) {
          if (externalSignal.aborted) onExternalAbort();
          else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
        try {
          const loaded = await loadRasterLodPackage({
            ...options,
            baseUrl,
            packageUrl,
            signal,
          });
          if (!isLive()) {
            const err = new Error('stale-or-cancelled');
            err.name = 'AbortError';
            throw err;
          }
          // Commit only while this attach epoch is live (no stale enable).
          rasterLodEnabled = true;
          rasterLodState = createCharacterLodRenderState({
            full: {
              vertexCount,
              indices,
              uvs,
              skinData,
              positions,
              normals,
              prevPositions,
            },
            bindMatrix: skinnedMesh.bindMatrix.elements,
            bindMatrixInverse: skinnedMesh.bindMatrixInverse.elements,
            enabled: true,
          });
          const attached = rasterLodState.attachPackage(loaded, liveRigIdentity());
          if (!isLive()) {
            clearRasterLodOwner();
            const err = new Error('stale-or-cancelled');
            err.name = 'AbortError';
            throw err;
          }
          if (!attached.ok) {
            rasterSelectionPacket = rasterLodState.select({ projectedPixelSize: 1e9 });
            rasterDrawPacket = rasterLodState.packetForDraw(rasterSelectionPacket);
            return { ...attached, mode: admission.mode };
          }
          rasterLodState.markUploaded('full');
          return { ...attached, mode: admission.mode };
        } finally {
          if (externalSignal) {
            externalSignal.removeEventListener?.('abort', onExternalAbort);
          }
        }
      });
      if (!gate.ok) {
        return {
          ok: false,
          issues: gate.issues,
          mode: admission.mode,
          stale: !!gate.stale,
          aborted: !!gate.aborted,
        };
      }
      return gate.result;
    },
    /**
     * Select raster LOD by projected height; skin the draw topology (selected
     * when uploaded matches, else held resident compact) with the current FBX
     * skeleton pose. Shadows/optical keep full mesh.
     */
    selectRasterLod({ projectedPixelSize, camPos = null, fov = 60, width = 1, height = 1 } = {}) {
      if (!rasterLodState?.enabled) {
        rasterSelectionPacket = null;
        rasterDrawPacket = null;
        return null;
      }
      let px = projectedPixelSize;
      if (!Number.isFinite(px)) {
        const dx = modelMatrix[12] - (camPos?.x || 0);
        const dy = modelMatrix[13] - (camPos?.y || 0);
        const dz = modelMatrix[14] - (camPos?.z || 0);
        px = estimateProjectedCharacterHeightPx({
          heightM: physicsProfile.height,
          distM: Math.hypot(dx, dy, dz),
          fovDeg: fov,
          renderHeight: height,
        });
      }
      const selected = rasterLodState.select({ projectedPixelSize: px });
      // Always route through skinSelected so pending resident-hold can pose the
      // uploaded compact topology (including when policy selected full).
      rasterSelectionPacket = rasterLodState.skinSelected(
        selected,
        skinnedMesh.skeleton.boneMatrices,
        skinnedMesh.matrixWorld.elements,
      );
      rasterDrawPacket = rasterLodState.packetForDraw(rasterSelectionPacket);
      return {
        selection: rasterSelectionPacket,
        draw: rasterDrawPacket,
        meshUploadDirty: rasterLodState.meshUploadDirty,
        projectedPixelSize: px,
      };
    },
    markRasterLodUploaded(level) {
      const result = rasterLodState?.markUploaded(level) ?? null;
      if (result?.invalidateMotion) {
        // Topology change: seed prev=current (compact seeded in markUploaded) and
        // drop incompatible eye/matrix motion history for the next presented frame.
        if ((level || 'full') === 'full') prevPositions.set(positions);
        viewMotionApi.resetMotionCorrespondence();
      }
      if (rasterLodState) {
        // Re-skin now-resident (or still-held) topology so the next draw is posed.
        const refreshLevel = rasterLodState.selectedLevel;
        rasterSelectionPacket = rasterLodState.skinSelected(
          {
            level: refreshLevel,
            desired: refreshLevel,
            fallback: false,
            reason: 'post-upload-refresh',
          },
          skinnedMesh.skeleton.boneMatrices,
          skinnedMesh.matrixWorld.elements,
        );
        rasterDrawPacket = rasterLodState.packetForDraw(rasterSelectionPacket);
      }
      return result;
    },
    getPhysicsProfile() {
      return { ...physicsProfile };
    },
    getFacingDirection() {
      return { x: -modelMatrix[8], y: -modelMatrix[9], z: -modelMatrix[10] };
    },
    getHitboxRadius() {
      return physicsProfile.collisionRadius;
    },
    syncHitboxRadius(radius) {
      syncHitboxRadiusImpl(radius);
    },
    getAnimationIds() {
      return Object.keys(actions);
    },
    setPreviewAnimation(name) {
      previewAnimation = name && actions[name] ? name : null;
      if (previewAnimation) playState(previewAnimation);
    },
    getPreviewAnimation() {
      return previewAnimation;
    },
    update(dt, state) {
      if (state.justJumped) jumpBoostTimer = 0.45;
      if (jumpBoostTimer > 0) jumpBoostTimer = Math.max(0, jumpBoostTimer - dt);
      if (state.isGrounded) {
        airTime = 0;
      } else {
        airTime += dt;
      }

      const verticalSpeed = dot3(state.playerVel, state.playerUp);
      const tangentVel = subScaled(state.playerVel, state.playerUp, verticalSpeed);
      const horizontalSpeed = Math.hypot(tangentVel.x, tangentVel.y, tangentVel.z);
      const animState = previewAnimation || resolveAnimState({
        isGrounded: state.isGrounded,
        hasMoveInput: state.hasMoveInput,
        isSprinting: state.isSprinting,
        verticalSpeed,
        horizontalSpeed,
        jumpBoostActive: jumpBoostTimer > 0,
        airTime,
      });
      prevMoveSpeed = state.moveSpeed ?? 0;
      playState(animState);

      const animDt = Number.isFinite(dt) ? Math.max(dt, 0) : 0;
      mixer.update(animDt);
      modelRoot.updateMatrixWorld(true);
      skinnedMesh.skeleton.update();
      rasterBounds = bakeSkinnedFrame(skinnedMesh, skinData, positions, normals);

      const up = normalize(state.isGrounded ? (state.supportNormal || state.playerUp) : state.playerUp);
      let targetForward = normalize(state.facingForward);
      targetForward = projectOnPlane(targetForward, up);
      if (len(targetForward) < 1e-6) targetForward = { x: 0, y: 0, z: 1 };
      targetForward = normalize(targetForward);
      const turnResponse = state.isGrounded
        ? (state.hasMoveInput ? 13.0 : 8.5)
        : 6.5;
      visualForward = turnCharacterDirection(visualForward, targetForward, up, turnResponse, dt);
      const basis = characterFacingBasis(up, visualForward);
      const right = basis.right;
      const forward = basis.forward;
      visualForward = forward;

      const frameFootAnchor = {
        x: physicsProfile.modelCenterBaked.x,
        y: physicsProfile.minY + FOOT_GROUND_SINK,
        z: physicsProfile.modelCenterBaked.z,
      };
      const footOffset = pointRotatedOffset(
        frameFootAnchor.x,
        frameFootAnchor.y,
        frameFootAnchor.z,
        right,
        up,
        forward,
      );
      mat4FromBasisTranslation(
        modelMatrix,
        right,
        up,
        forward,
        state.playerPos.x - state.renderOrigin.x - footOffset.x,
        state.playerPos.y - state.renderOrigin.y - footOffset.y,
        state.playerPos.z - state.renderOrigin.z - footOffset.z,
      );
      if (state.isGrounded) {
        snapModelMatrixFeetUpOnly(
          modelMatrix,
          positions,
          vertexCount,
          heightAlongAxis(
            state.playerPos.x - state.renderOrigin.x,
            state.playerPos.y - state.renderOrigin.y,
            state.playerPos.z - state.renderOrigin.z,
            up,
          ),
          up,
        );
      }

      const origin = transformPointMat4(modelMatrix, 0, 0, 0);
      const hitR = state.hitboxRadius ?? HITBOX_RADIUS;
      const shadowLift = Math.max(physicsProfile.height * 0.46, hitR * 0.95);
      shadowSphere = {
        center: {
          x: origin.x + up.x * shadowLift,
          y: origin.y + up.y * shadowLift,
          z: origin.z + up.z * shadowLift,
        },
        radius: Math.max(hitR * 0.5, physicsProfile.height * 0.105),
      };
      shadowCapsuleCount = 0;
      const capsuleRadiusScale = physicsProfile.height;
      for (const [boneAName, boneBName, radiusScale] of SHADOW_CAPSULE_SEGMENTS) {
        const boneA = bonesByName.get(boneAName);
        const boneB = bonesByName.get(boneBName);
        if (!boneA || !boneB) continue;
        boneA.getWorldPosition(_boneA);
        boneB.getWorldPosition(_boneB);
        const a = transformPointMat4(modelMatrix, _boneA.x, _boneA.y, _boneA.z);
        const b = transformPointMat4(modelMatrix, _boneB.x, _boneB.y, _boneB.z);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const segLen = Math.hypot(dx, dy, dz);
        if (segLen < 1e-4) continue;
        const radius = Math.max(physicsProfile.collisionRadius * 0.12, capsuleRadiusScale * radiusScale);
        const base = shadowCapsuleCount * 8;
        shadowCapsuleData[base + 0] = a.x;
        shadowCapsuleData[base + 1] = a.y;
        shadowCapsuleData[base + 2] = a.z;
        shadowCapsuleData[base + 3] = radius;
        shadowCapsuleData[base + 4] = b.x;
        shadowCapsuleData[base + 5] = b.y;
        shadowCapsuleData[base + 6] = b.z;
        shadowCapsuleData[base + 7] = clamp01(segLen / Math.max(physicsProfile.height, 1e-4));
        shadowCapsuleCount += 1;
      }
      shadowCapsules = shadowCapsuleCount > 0
        ? {
            data: shadowCapsuleData,
            count: shadowCapsuleCount,
          }
        : null;
      shadowPlanePoint = transformPointMat4(
        modelMatrix,
        frameFootAnchor.x,
        frameFootAnchor.y,
        frameFootAnchor.z,
      );

      lightingAnchor = {
        x: state.playerPos.x - state.renderOrigin.x + up.x * (physicsProfile.height * 0.55),
        y: state.playerPos.y - state.renderOrigin.y + up.y * (physicsProfile.height * 0.55),
        z: state.playerPos.z - state.renderOrigin.z + up.z * (physicsProfile.height * 0.55),
      };
    },
    getShadowSphere() {
      return shadowSphere;
    },
    getShadowCapsules() {
      return shadowCapsules;
    },
    getLightingAnchor() {
      return lightingAnchor;
    },
    getShadowPlanePoint() {
      return shadowPlanePoint;
    },
    buildDrawState(view) {
      buildViewProjForView(viewProjMatrix, view);
      const streams = activeRasterStreams();
      return {
        modelMatrix,
        viewProjMatrix,
        prevModelMatrix,
        prevViewProjMatrix,
        motionValid: streams.skipDraw ? false : viewMotionApi.motionPoseValid,
        screenYBias: 0,
        positions: streams.positions,
        prevPositions: streams.prevPositions,
        normals: streams.normals,
        uvs: streams.uvs,
        indexCount: streams.indexCount,
        skipDraw: streams.skipDraw === true,
        lodLevel: streams.lodLevel ?? 'full',
      };
    },
    /**
     * Per-view raster draw: shared posed vertices, independent eye model/viewProj
     * snapshots so stereo/compare do not share one previous matrix.
     */
    createViewDrawState(view) {
      const streams = activeRasterStreams();
      const state = viewMotionApi.createViewDrawState(view);
      viewProjMatrix.set(state.viewProjMatrix);
      state.lodLevel = streams.lodLevel ?? 'full';
      state.skipDraw = streams.skipDraw === true;
      if (streams.skipDraw) {
        state.indexCount = 0;
        state.motionValid = false;
      }
      return state;
    },
    /** Queue per-view matrix commit; skin/positions advance only in commitPresentedPose. */
    notePresentedView(drawState) {
      viewMotionApi.notePresentedView(drawState);
    },
    noteCulledView(drawState) {
      viewMotionApi.noteCulledView(drawState);
    },
    commitPresentedPose() {
      prevPositions.set(positions);
      // Do not advance compact prev correspondence for frames that skipped raster draw.
      if (rasterLodState && rasterSelectionPacket && rasterDrawPacket?.skipDraw !== true) {
        rasterLodState.commitRasterPrev(rasterSelectionPacket);
      }
      const last = viewMotionApi.commitPresentedViews();
      if (last) {
        prevViewProjMatrix.set(last.viewProj);
        prevModelMatrix.set(last.model);
      } else {
        prevModelMatrix.set(modelMatrix);
        prevViewProjMatrix.set(viewProjMatrix);
      }
    },
    resetMotionCorrespondence() {
      viewMotionApi.resetMotionCorrespondence();
      prevPositions.set(positions);
      prevModelMatrix.set(modelMatrix);
      prevViewProjMatrix.set(viewProjMatrix);
    },
    getHeadlampPosition() {
      const i = headlampVertex * 3;
      return transformPointMat4(modelMatrix,
        positions[i] + normals[i] * 0.07,
        positions[i + 1] + normals[i + 1] * 0.07,
        positions[i + 2] + normals[i + 2] * 0.07);
    },
    buildShadowBvh() {
      shadowBvh ??= createCharacterShadowBvh(positions, indices);
      return shadowBvh.refit(positions, uvs, modelMatrix);
    },
    getShadowGpuInput() {
      shadowBvh ??= createCharacterShadowBvh(positions, indices);
      shadowGpuPlan ??= createCharacterShadowGpuPlan(shadowBvh, indices, positions.length / 3);
      // The RHI snapshots these mutable animation arrays before GPU writes.
      return { plan: shadowGpuPlan, positions, uvs, model: modelMatrix };
    },
    buildRayMesh({
      screenPx,
      renderOrigin,
      up,
      right,
      forward,
      centerWorld,
      minTris = 0,
    }) {
      if (!window.EngineCharacterRayLod) return null;
      const center = centerWorld ?? {
        x: modelMatrix[12] + renderOrigin.x,
        y: modelMatrix[13] + renderOrigin.y,
        z: modelMatrix[14] + renderOrigin.z,
      };
      const localCenter = {
        x: center.x - renderOrigin.x,
        y: center.y - renderOrigin.y,
        z: center.z - renderOrigin.z,
      };
      return window.EngineCharacterRayLod.build({
        positions,
        uvs,
        indices,
        modelMatrix,
        renderOrigin,
        screenPx,
        heightM: physicsProfile.height,
        center: localCenter,
        up,
        right,
        forward,
        radius: physicsProfile.collisionRadius,
        minTris,
      });
    },
  };
}

window.EngineCharacterReady = createCharacterSystem().catch((error) => {
  console.error('EngineCharacter failed:', error);
  return null;
});
