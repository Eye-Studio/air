import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  CHARACTER_LOD_PACKAGE_BASE_URL,
  CHARACTER_LOD_PACKAGE_GLOBAL,
  LEVEL_COUNTS,
  createCharacterLodRenderState,
  createOptionalRasterLodAttachOwner,
  decodeLodLevelStreams,
  estimateProjectedCharacterHeightPx,
  isLoopbackCharacterRasterLodQa,
  readCharacterLodPackageMarker,
  resolveCharacterRasterLodAdmission,
  shouldEnableCharacterRasterLod,
  validateFbxRigIdentity,
} from '../engine/character/lod-render-state.mjs';
import { createCharacterLodPackageBuildMarker } from '../tools/build-info.mjs';
import {
  buildLodPackageSidecar,
  buildSourceRigIdentity,
  fullOnlyReadiness,
} from '../engine/character/lod-policy.mjs';
import { prepareBindSkinData, skinVertices } from '../engine/character/skinning.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bakedManifest = JSON.parse(
  readFileSync(join(root, 'assets/character/baked-v5/manifest.json'), 'utf8'),
);
const rig = buildSourceRigIdentity(bakedManifest);

function identityBoneMatrices(boneCount) {
  const out = new Float32Array(boneCount * 16);
  for (let i = 0; i < boneCount; i++) {
    const b = i * 16;
    out[b] = 1; out[b + 5] = 1; out[b + 10] = 1; out[b + 15] = 1;
  }
  return out;
}

function identityMat4() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function makeAttr(array, itemSize, count) {
  return {
    array,
    itemSize,
    count,
    getComponent(i, c) { return array[i * itemSize + c]; },
  };
}

/** Compact synthetic streams with exact vertex/triangle targets (not proven hashes). */
function synthesizeLevel(vertexCount, triangleCount) {
  const position = new Float32Array(vertexCount * 3);
  const normal = new Float32Array(vertexCount * 3);
  const uv = new Float32Array(vertexCount * 2);
  const skinIndex = new Float32Array(vertexCount * 4);
  const skinWeight = new Float32Array(vertexCount * 4);
  for (let i = 0; i < vertexCount; i++) {
    position[i * 3] = (i % 32) * 0.01;
    position[i * 3 + 1] = Math.floor(i / 32) * 0.01;
    normal[i * 3 + 1] = 1;
    uv[i * 2] = (i % 32) / 32;
    uv[i * 2 + 1] = (Math.floor(i / 32) % 32) / 32;
    skinWeight[i * 4] = 1;
  }
  const indices = new Uint32Array(triangleCount * 3);
  for (let t = 0; t < triangleCount; t++) {
    const a = t % vertexCount;
    indices[t * 3] = a;
    indices[t * 3 + 1] = (a + 1) % vertexCount;
    indices[t * 3 + 2] = (a + 2) % vertexCount;
  }
  const toU8 = (typed) => new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  return {
    decoded: {
      vertexCount,
      triangleCount,
      indexCount: indices.length,
      position,
      normal,
      uv,
      skinIndex,
      skinWeight,
      indices,
    },
    raw: {
      position: toU8(position),
      normal: toU8(normal),
      uv: toU8(uv),
      skinIndex: toU8(skinIndex),
      skinWeight: toU8(skinWeight),
      indices: toU8(indices),
    },
  };
}

function makeFullOwnerStreams() {
  const vertexCount = LEVEL_COUNTS.full.vertexCount;
  const triangleCount = LEVEL_COUNTS.full.triangleCount;
  const position = new Float32Array(vertexCount * 3);
  const normal = new Float32Array(vertexCount * 3);
  const uv = new Float32Array(vertexCount * 2);
  const skinIndex = new Float32Array(vertexCount * 4);
  const skinWeight = new Float32Array(vertexCount * 4);
  for (let i = 0; i < vertexCount; i++) {
    normal[i * 3 + 1] = 1;
    skinWeight[i * 4] = 1;
  }
  const indices = new Uint32Array(triangleCount * 3);
  for (let t = 0; t < triangleCount; t++) {
    const a = t % vertexCount;
    indices[t * 3] = a;
    indices[t * 3 + 1] = (a + 1) % vertexCount;
    indices[t * 3 + 2] = (a + 2) % vertexCount;
  }
  const geometry = {
    attributes: {
      position: makeAttr(position, 3, vertexCount),
      normal: makeAttr(normal, 3, vertexCount),
      uv: makeAttr(uv, 2, vertexCount),
      skinIndex: makeAttr(skinIndex, 4, vertexCount),
      skinWeight: makeAttr(skinWeight, 4, vertexCount),
    },
  };
  const bind = identityMat4();
  const skinData = prepareBindSkinData(geometry, bind);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const prevPositions = new Float32Array(vertexCount * 3);
  skinVertices(skinData, identityBoneMatrices(52), bind, bind, positions, normals);
  return {
    vertexCount,
    indices,
    uvs: uv,
    skinData,
    positions,
    normals,
    prevPositions,
    bind,
  };
}

test('loopback QA opt-in is explicit; default stays off', () => {
  assert.equal(shouldEnableCharacterRasterLod({
    hostname: 'localhost',
    search: '?framePerf=1&characterRasterLod=1',
    globalObject: {},
  }), true);
  assert.equal(isLoopbackCharacterRasterLodQa({
    hostname: 'localhost',
    search: '?framePerf=1&characterRasterLod=1',
  }), true);
  assert.equal(shouldEnableCharacterRasterLod({
    hostname: 'example.com',
    search: '?framePerf=1&characterRasterLod=1',
    globalObject: {},
  }), false);
  assert.equal(shouldEnableCharacterRasterLod({
    hostname: 'localhost',
    search: '',
    globalObject: {},
  }), false);
  assert.equal(shouldEnableCharacterRasterLod({
    hostname: 'localhost',
    search: '?framePerf=1&characterRasterLod=1&characterRasterLod=1',
    globalObject: {},
  }), false);
});

test('ordinary packaged admission uses fixed same-origin directory; unpackaged stays off', () => {
  const marker = createCharacterLodPackageBuildMarker();
  assert.deepEqual(readCharacterLodPackageMarker(marker), {
    present: true,
    optional: true,
    activated: false,
    artifactRel: 'assets/character/lod-package',
  });
  assert.equal(readCharacterLodPackageMarker({ ...marker, activated: true }), null);
  assert.equal(readCharacterLodPackageMarker({ ...marker, artifactRel: 'evil' }), null);

  const unpacked = resolveCharacterRasterLodAdmission({
    hostname: 'airengine.tech',
    search: '',
    globalObject: {},
  });
  assert.equal(unpacked.admitted, false);
  assert.equal(unpacked.mode, 'off');
  assert.equal(unpacked.baseUrl, undefined);

  const ordinary = resolveCharacterRasterLodAdmission({
    hostname: 'airengine.tech',
    search: '?characterLodPackage=https://evil.example/pkg/',
    packageMarker: marker,
    globalObject: {},
  });
  assert.equal(ordinary.admitted, true);
  assert.equal(ordinary.mode, 'ordinary-packaged');
  assert.equal(ordinary.baseUrl, CHARACTER_LOD_PACKAGE_BASE_URL);
  assert.equal(ordinary.packageUrl, undefined);
  assert.equal(shouldEnableCharacterRasterLod({
    hostname: 'cdn.example',
    search: '',
    packageMarker: marker,
    globalObject: {},
  }), true);

  const injected = resolveCharacterRasterLodAdmission({
    hostname: 'airengine.tech',
    search: '',
    globalObject: { [CHARACTER_LOD_PACKAGE_GLOBAL]: marker },
  });
  assert.equal(injected.mode, 'ordinary-packaged');
  assert.equal(injected.baseUrl, CHARACTER_LOD_PACKAGE_BASE_URL);
});

test('loopback QA stays separate and may use caller package URL; ordinary never does', () => {
  const qa = resolveCharacterRasterLodAdmission({
    hostname: '127.0.0.1',
    search: '?framePerf=1&characterRasterLod=1&characterLodPackage=https://fixture.local/pkg/',
    packageMarker: createCharacterLodPackageBuildMarker(),
    globalObject: {},
  });
  assert.equal(qa.mode, 'loopback-qa');
  assert.equal(qa.baseUrl, 'https://fixture.local/pkg/');
  assert.equal(qa.packageUrl, undefined);

  const qaMissing = resolveCharacterRasterLodAdmission({
    hostname: 'localhost',
    search: '?framePerf=1&characterRasterLod=1',
    globalObject: {},
  });
  assert.equal(qaMissing.mode, 'loopback-qa');
  assert.equal(qaMissing.baseUrl, undefined);
  assert.equal(qaMissing.packageUrl, null);
});

test('app.js uses character admission owner; ordinary attach is post-present non-blocking', () => {
  const src = readFileSync(join(root, 'env/browser/app.js'), 'utf8');
  assert.match(src, /resolveRasterLodAdmission/);
  assert.match(src, /pendingOrdinaryRasterLodAttach/);
  assert.match(src, /loopback-qa/);
  assert.match(src, /ordinary-packaged/);
  assert.match(src, /characterLodUploadOwner\?\.cancel\(\)/);
  assert.match(src, /cancelOptionalRasterLodPackage/);
  assert.match(src, /attachOptionalRasterLodPackage/);
  // No mirrored package-directory constants or admission helpers in app.
  assert.doesNotMatch(src, /var CHARACTER_LOD_PACKAGE_BASE_URL/);
  assert.doesNotMatch(src, /function resolveCharacterRasterLodAdmission/);
  assert.doesNotMatch(src, /lodParams\.get\('characterLodPackage'\)/);
  // Loopback QA still awaits; ordinary only arms a pending post-present attach.
  assert.match(src, /mode === 'loopback-qa'/);
  assert.match(src, /mode === 'ordinary-packaged'/);
  assert.match(src, /pendingOrdinaryRasterLodAttach = \{\s*layer:/);
});

test('optional attach owner: slow pack / error / exit refuse stale commits', async () => {
  const owner = createOptionalRasterLodAttachOwner();
  let committed = 0;

  const slow = owner.run(async ({ signal, isLive }) => {
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, 40);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      }, { once: true });
    });
    if (!isLive()) {
      const err = new Error('stale');
      err.name = 'AbortError';
      throw err;
    }
    committed += 1;
    return { ok: true };
  });

  owner.cancel('scene-exit');
  const slowResult = await slow;
  assert.equal(slowResult.ok, false);
  assert.ok(slowResult.aborted || slowResult.stale);
  assert.equal(committed, 0);
  assert.ok(['scene-exit', 'cancelled', 'aborted', 'stale'].includes(owner.lastOutcome));

  const errResult = await owner.run(async () => {
    throw new Error('pack-corrupt');
  });
  assert.equal(errResult.ok, false);
  assert.deepEqual([...errResult.issues], ['pack-corrupt']);
  assert.equal(owner.lastOutcome, 'error');
  assert.equal(committed, 0);

  const okResult = await owner.run(async ({ isLive }) => {
    assert.equal(isLive(), true);
    committed += 1;
    return { tag: 'ready' };
  });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.result.tag, 'ready');
  assert.equal(committed, 1);

  // Exit after start but before commit: superseded run must not land.
  let secondCommit = 0;
  const racing = owner.run(async ({ signal, isLive }) => {
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, 30);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      }, { once: true });
    });
    if (!isLive()) return null;
    secondCommit += 1;
    return { tag: 'stale-if-cancelled' };
  });
  owner.cancel('scene-exit');
  const raced = await racing;
  assert.equal(raced.ok, false);
  assert.equal(secondCommit, 0);
});

test('projected height metric matches hysteresis selection bands', () => {
  const near = estimateProjectedCharacterHeightPx({
    heightM: 1.78, distM: 2, fovDeg: 60, renderHeight: 720,
  });
  const mid = estimateProjectedCharacterHeightPx({
    heightM: 1.78, distM: 8, fovDeg: 60, renderHeight: 720,
  });
  const far = estimateProjectedCharacterHeightPx({
    heightM: 1.78, distM: 40, fovDeg: 60, renderHeight: 720,
  });
  assert.ok(near > 320);
  assert.ok(mid > 120 && mid < 280);
  assert.ok(far < 120);
});

test('FBX rig identity requires 52 bones and baked-v5 bind/counts', () => {
  const live = {
    boneCount: 52,
    vertexCount: rig.vertexCount,
    triangleCount: rig.triangleCount,
    bindMatrix: Float32Array.from(rig.bindMatrix),
    bindMatrixInverse: Float32Array.from(rig.bindMatrixInverse),
  };
  assert.equal(validateFbxRigIdentity(live, rig).ok, true);
  assert.equal(validateFbxRigIdentity({ ...live, boneCount: 51 }, rig).ok, false);
  assert.equal(validateFbxRigIdentity({ ...live, vertexCount: 1 }, rig).ok, false);
});

test('decode rejects corrupt compact streams; accepts exact 24k/8k counts', () => {
  const medium = synthesizeLevel(LEVEL_COUNTS.medium.vertexCount, LEVEL_COUNTS.medium.triangleCount);
  const decoded = decodeLodLevelStreams(medium.raw, LEVEL_COUNTS.medium);
  assert.equal(decoded.triangleCount, 24000);
  assert.equal(decoded.vertexCount, 21004);
  assert.equal(decoded.indexCount, 72000);
  const distant = synthesizeLevel(LEVEL_COUNTS.distant.vertexCount, LEVEL_COUNTS.distant.triangleCount);
  assert.equal(decodeLodLevelStreams(distant.raw, LEVEL_COUNTS.distant).triangleCount, 8000);
  assert.throws(() => decodeLodLevelStreams(medium.raw, { vertexCount: 1 }), /vertexCount/);
});

test('owner mocked packet/dispatch: 94.8k/24k/8k reach draw when uploaded; missing stays full', () => {
  const full = makeFullOwnerStreams();
  const state = createCharacterLodRenderState({
    full,
    bindMatrix: full.bind,
    bindMatrixInverse: full.bind,
    enabled: true,
  });
  state.markUploaded('full');

  const missing = state.select({ projectedPixelSize: 50 });
  assert.equal(missing.level, 'full');
  assert.equal(missing.reason, 'ready-full-fallback');
  const missingDraw = state.mockDispatch(missing);
  assert.equal(missingDraw.triangleCount, 94800);
  assert.equal(missingDraw.indexCount, 284400);
  assert.equal(missingDraw.shadow, 'full');
  assert.equal(missingDraw.optical, 'full');
  assert.equal(missingDraw.reachedDraw, true);

  const medium = synthesizeLevel(LEVEL_COUNTS.medium.vertexCount, LEVEL_COUNTS.medium.triangleCount);
  const distant = synthesizeLevel(LEVEL_COUNTS.distant.vertexCount, LEVEL_COUNTS.distant.triangleCount);
  const sidecar = buildLodPackageSidecar({
    rig,
    sourceStreams: Object.fromEntries(
      ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'].map((k) => [
        k, { bytes: 4, sha256: '0'.repeat(64) },
      ]),
    ),
    levels: {
      medium: {
        requestedTriangles: 24000,
        achievedTriangles: 24000,
        vertexCount: 21004,
        streams: Object.fromEntries(
          ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'].map((k) => [
            k, { bytes: medium.raw[k].byteLength, sha256: '1'.repeat(64) },
          ]),
        ),
      },
      distant: {
        requestedTriangles: 8000,
        achievedTriangles: 8000,
        vertexCount: 8810,
        streams: Object.fromEntries(
          ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'].map((k) => [
            k, { bytes: distant.raw[k].byteLength, sha256: '2'.repeat(64) },
          ]),
        ),
      },
    },
  });
  const attached = state.attachPackage({
    ok: true,
    sidecar,
    levels: {
      medium: { streams: medium.raw },
      distant: { streams: distant.raw },
    },
    readiness: { full: true, medium: true, distant: true },
  }, {
    boneCount: 52,
    vertexCount: rig.vertexCount,
    triangleCount: rig.triangleCount,
    bindMatrix: Float32Array.from(rig.bindMatrix),
    bindMatrixInverse: Float32Array.from(rig.bindMatrixInverse),
  });
  assert.equal(attached.ok, true);
  assert.deepEqual(attached.readiness, { full: true, medium: true, distant: true });

  const bones = identityBoneMatrices(52);
  const world = identityMat4();

  const farSel = state.select({ projectedPixelSize: 50 });
  assert.equal(farSel.level, 'distant');
  const farSkinned = state.skinSelected(farSel, bones, world);
  assert.equal(farSkinned.triangleCount, 8000);
  assert.equal(farSkinned.indexCount, 24000);
  assert.equal(farSkinned.vertexCount, 8810);
  assert.equal(farSkinned.consumers.shadow, 'full');
  // Not yet uploaded → conservative full draw packet.
  assert.equal(state.packetForDraw(farSkinned).level, 'full');
  state.markUploaded('distant');
  const farDraw = state.mockDispatch(farSkinned);
  assert.equal(farDraw.level, 'distant');
  assert.equal(farDraw.triangleCount, 8000);
  assert.equal(farDraw.vertexCount, 8810);
  assert.equal(farDraw.indexCount, 24000);
  assert.equal(farDraw.reachedDraw, true);

  const midSel = state.select({ projectedPixelSize: 200 });
  assert.equal(midSel.level, 'medium');
  const midSkinned = state.skinSelected(midSel, bones, world);
  state.markUploaded('medium');
  const midDraw = state.mockDispatch(midSkinned);
  assert.equal(midDraw.level, 'medium');
  assert.equal(midDraw.triangleCount, 24000);
  assert.equal(midDraw.vertexCount, 21004);
  assert.equal(midDraw.indexCount, 72000);

  const nearSel = state.select({ projectedPixelSize: 500 });
  assert.equal(nearSel.level, 'full');
  state.markUploaded('full');
  const nearDraw = state.mockDispatch(nearSel);
  assert.equal(nearDraw.triangleCount, 94800);
  assert.equal(nearDraw.vertexCount, 65691);
  assert.equal(nearDraw.indexCount, 284400);

  const mesh = state.getRasterMeshUpload({ color: 'x' });
  assert.equal(mesh.lodLevel, 'full');
  assert.equal(mesh.indexCount, 284400);
  assert.equal(mesh.vertexCount, 65691);
});

test('disabled owner never leaves full readiness', () => {
  const full = makeFullOwnerStreams();
  const state = createCharacterLodRenderState({
    full,
    bindMatrix: full.bind,
    bindMatrixInverse: full.bind,
    enabled: false,
  });
  assert.deepEqual(state.readiness, fullOnlyReadiness());
  const packet = state.select({ projectedPixelSize: 10 });
  assert.equal(packet.level, 'full');
  assert.equal(state.mockDispatch(packet).triangleCount, 94800);
});

function attachProvenLevels(state) {
  const medium = synthesizeLevel(LEVEL_COUNTS.medium.vertexCount, LEVEL_COUNTS.medium.triangleCount);
  const distant = synthesizeLevel(LEVEL_COUNTS.distant.vertexCount, LEVEL_COUNTS.distant.triangleCount);
  const sidecar = buildLodPackageSidecar({
    rig,
    sourceStreams: Object.fromEntries(
      ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'].map((k) => [
        k, { bytes: 4, sha256: '0'.repeat(64) },
      ]),
    ),
    levels: {
      medium: {
        requestedTriangles: 24000,
        achievedTriangles: 24000,
        vertexCount: 21004,
        streams: Object.fromEntries(
          ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'].map((k) => [
            k, { bytes: medium.raw[k].byteLength, sha256: '1'.repeat(64) },
          ]),
        ),
      },
      distant: {
        requestedTriangles: 8000,
        achievedTriangles: 8000,
        vertexCount: 8810,
        streams: Object.fromEntries(
          ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'].map((k) => [
            k, { bytes: distant.raw[k].byteLength, sha256: '2'.repeat(64) },
          ]),
        ),
      },
    },
  });
  const attached = state.attachPackage({
    ok: true,
    sidecar,
    levels: {
      medium: { streams: medium.raw },
      distant: { streams: distant.raw },
    },
    readiness: { full: true, medium: true, distant: true },
  }, {
    boneCount: 52,
    vertexCount: rig.vertexCount,
    triangleCount: rig.triangleCount,
    bindMatrix: Float32Array.from(rig.bindMatrix),
    bindMatrixInverse: Float32Array.from(rig.bindMatrixInverse),
  });
  assert.equal(attached.ok, true);
  return { medium, distant };
}

/**
 * Scripted browser call path (no GPU): select → dirty → meshUpload snapshot →
 * deferred markUploaded → packetForDraw / next-frame motion flags.
 * Mirrors env/browser/app.js syncCharacterMeshToRHI + scheduleCharacterRasterLodUpload.
 */
function scriptDeferredUpload(state, { fromPx, toPx, bones, world }) {
  const fromSel = state.select({ projectedPixelSize: fromPx });
  const fromSkinned = state.skinSelected(fromSel, bones, world);
  state.markUploaded(fromSel.level);
  assert.equal(state.packetForDraw(fromSkinned).level, fromSel.level);

  const toSel = state.select({ projectedPixelSize: toPx });
  const toSkinned = state.skinSelected(toSel, bones, world);
  assert.equal(state.meshUploadDirty, true);
  const pendingUpload = state.getRasterMeshUpload({ color: 'x' });
  assert.equal(pendingUpload.lodLevel, toSel.level);

  // While async topology upload is pending, skin/draw the uploaded resident
  // compact topology (never bind selected/full streams against it).
  const pendingDraw = state.packetForDraw(toSkinned);
  return { fromSel, toSel, toSkinned, pendingUpload, pendingDraw };
}

test('deferred compact-to-compact holds resident counts until matching topology uploaded', () => {
  const full = makeFullOwnerStreams();
  const state = createCharacterLodRenderState({
    full,
    bindMatrix: full.bind,
    bindMatrixInverse: full.bind,
    enabled: true,
  });
  attachProvenLevels(state);
  const bones = identityBoneMatrices(52);
  const world = identityMat4();

  const race = scriptDeferredUpload(state, {
    fromPx: 200, // medium
    toPx: 50, // distant
    bones,
    world,
  });
  assert.equal(race.fromSel.level, 'medium');
  assert.equal(race.toSel.level, 'distant');
  assert.equal(race.pendingDraw.skipDraw, false);
  assert.equal(race.pendingDraw.level, 'medium');
  assert.equal(race.pendingDraw.reason, 'holding-resident-until-upload');
  assert.equal(race.pendingDraw.desired, 'distant');
  assert.equal(race.pendingDraw.triangleCount, 24000);
  assert.equal(race.pendingDraw.vertexCount, 21004);
  assert.equal(race.pendingDraw.indexCount, 72000);
  assert.equal(race.toSkinned.level, 'medium');
  const pendingDispatch = state.mockDispatch(race.toSkinned);
  assert.equal(pendingDispatch.reachedDraw, true);
  assert.equal(pendingDispatch.triangleCount, 24000);
  assert.equal(pendingDispatch.shadow, 'full');
  assert.equal(pendingDispatch.optical, 'full');

  // Motion: resident prev advances while holding (separate from selected distant).
  state.commitRasterPrev(race.toSkinned);
  assert.deepEqual(
    Array.from(race.pendingDraw.prevPositions.subarray(0, 9)),
    Array.from(race.pendingDraw.positions.subarray(0, 9)),
  );

  const marked = state.markUploaded(race.pendingUpload.lodLevel);
  assert.equal(marked.transitioned, true);
  assert.equal(marked.invalidateMotion, true);
  assert.equal(marked.uploadedLevel, 'distant');
  assert.equal(marked.meshUploadDirty, false);

  const afterSkinned = state.skinSelected(race.toSel, bones, world);
  const after = state.packetForDraw(afterSkinned);
  assert.equal(after.skipDraw, false);
  assert.equal(after.level, 'distant');
  assert.equal(after.triangleCount, 8000);
  assert.equal(after.vertexCount, 8810);
  // Resident-hold never skinned distant while pending; markUploaded seeded
  // prev=then-positions (empty). First presented commit aligns prev to pose.
  state.commitRasterPrev(afterSkinned);
  assert.deepEqual(
    Array.from(after.prevPositions.subarray(0, 9)),
    Array.from(after.positions.subarray(0, 9)),
  );
  assert.equal(state.mockDispatch(afterSkinned).reachedDraw, true);
});

test('deferred compact-to-full holds resident until full topology commits', () => {
  const full = makeFullOwnerStreams();
  const state = createCharacterLodRenderState({
    full,
    bindMatrix: full.bind,
    bindMatrixInverse: full.bind,
    enabled: true,
  });
  attachProvenLevels(state);
  const bones = identityBoneMatrices(52);
  const world = identityMat4();

  const race = scriptDeferredUpload(state, {
    fromPx: 50, // distant
    toPx: 500, // full
    bones,
    world,
  });
  assert.equal(race.fromSel.level, 'distant');
  assert.equal(race.toSel.level, 'full');
  assert.equal(race.pendingDraw.skipDraw, false);
  assert.equal(race.pendingDraw.level, 'distant');
  assert.equal(race.pendingDraw.reason, 'holding-resident-until-upload');
  assert.equal(race.pendingDraw.desired, 'full');
  assert.equal(race.pendingDraw.triangleCount, 8000);
  assert.equal(race.pendingDraw.vertexCount, 8810);
  assert.equal(race.pendingDraw.indexCount, 24000);
  // Must not emit full streams while distant indices are still resident.
  assert.notEqual(race.pendingDraw.level, 'full');
  assert.equal(state.mockDispatch(race.toSkinned).reachedDraw, true);
  assert.equal(state.mockDispatch(race.toSkinned).triangleCount, 8000);

  const marked = state.markUploaded('full');
  assert.equal(marked.transitioned, true);
  assert.equal(marked.invalidateMotion, true);
  assert.equal(marked.uploadedLevel, 'full');

  const afterSkinned = state.skinSelected(race.toSel, bones, world);
  const after = state.packetForDraw(afterSkinned);
  assert.equal(after.skipDraw, false);
  assert.equal(after.level, 'full');
  assert.equal(after.triangleCount, 94800);
  assert.equal(after.vertexCount, 65691);
  assert.equal(state.mockDispatch(afterSkinned).reachedDraw, true);
});

test('character-pass scripted path skips mismatched lod/stream draws', async () => {
  const renders = [];
  const device = {
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer(descriptor) {
      return { ...descriptor, destroyed: 0, destroy() { this.destroyed++; } };
    },
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async (descriptor) => descriptor,
    queue: { writeBuffer() {} },
  };
  const window = { EngineCharacterShaders: { surface: 'surface-fixture', shadow: 'shadow-fixture' } };
  vm.runInNewContext(readFileSync(join(root, 'rhi/character-pass.js'), 'utf8'), {
    window, Float32Array, Uint16Array, Uint32Array, performance: { now: () => 0 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 },
  });
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm');
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const encoder = {
    beginRenderPass() {
      const render = { draws: [] };
      renders.push(render);
      return {
        setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {},
        setVertexBuffer() {}, setIndexBuffer() {},
        drawIndexed(count) { render.draws.push(count); },
        end() {},
      };
    },
  };
  const lighting = { sunDir: { x: 0, y: 1, z: 0 }, sunIntensity: 1, ambient: 0.2, exposure: 1 };
  const viewport = { x: 0, y: 0, width: 4, height: 4 };

  await pass.uploadMesh({
    vertexCount: 3,
    indexCount: 3,
    indices: new Uint16Array([0, 1, 2]),
    lodLevel: 'medium',
  });
  const matching = {
    viewProjMatrix: identity, modelMatrix: identity, prevViewProjMatrix: identity, prevModelMatrix: identity,
    positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6),
    prevPositions: new Float32Array(9), motionValid: true, lodLevel: 'medium',
  };
  pass.draw(encoder, {}, {}, matching, viewport, lighting, null, null, {});
  assert.equal(renders.length, 1);
  assert.deepEqual(renders[0].draws, [3]);

  const mismatchFull = { ...matching, lodLevel: 'full', positions: new Float32Array(9) };
  pass.draw(encoder, {}, {}, mismatchFull, viewport, lighting, null, null, {});
  assert.equal(renders.length, 1, 'lodLevel mismatch must not draw');

  const skip = { ...matching, skipDraw: true };
  pass.draw(encoder, {}, {}, skip, viewport, lighting, null, null, {});
  assert.equal(renders.length, 1, 'skipDraw must not draw');

  const streamMismatch = {
    ...matching,
    lodLevel: 'medium',
    positions: new Float32Array(65691 * 3),
    normals: new Float32Array(65691 * 3),
    uvs: new Float32Array(65691 * 2),
    prevPositions: new Float32Array(65691 * 3),
  };
  pass.draw(encoder, {}, {}, streamMismatch, viewport, lighting, null, null, {});
  assert.equal(renders.length, 1, 'full streams vs compact resident must not draw');
});

test('selection race during deferred upload re-dirties; full fallback only when full resident', () => {
  const full = makeFullOwnerStreams();
  const state = createCharacterLodRenderState({
    full,
    bindMatrix: full.bind,
    bindMatrixInverse: full.bind,
    enabled: true,
  });
  attachProvenLevels(state);
  const bones = identityBoneMatrices(52);
  const world = identityMat4();

  state.markUploaded('full');
  const mid = state.skinSelected(state.select({ projectedPixelSize: 200 }), bones, world);
  assert.equal(mid.level, 'medium');
  // Full still resident → safe full fallback while medium upload pending.
  const awaiting = state.packetForDraw(mid);
  assert.equal(awaiting.level, 'full');
  assert.equal(awaiting.skipDraw, false);
  assert.equal(awaiting.reason, 'awaiting-mesh-upload');
  assert.equal(state.mockDispatch(mid).reachedDraw, true);

  const firstUpload = state.getRasterMeshUpload({ color: 'x' });
  assert.equal(firstUpload.lodLevel, 'medium');
  // Selection races ahead to distant before medium upload completes.
  const farSel = state.select({ projectedPixelSize: 50 });
  assert.equal(farSel.level, 'distant');
  // Still full-resident: pre-skins distant; draw stays full until medium lands.
  const farWhileFull = state.skinSelected(farSel, bones, world);
  assert.equal(farWhileFull.level, 'distant');
  assert.equal(state.packetForDraw(farWhileFull).level, 'full');

  const markedMedium = state.markUploaded(firstUpload.lodLevel);
  assert.equal(markedMedium.uploadedLevel, 'medium');
  assert.equal(markedMedium.meshUploadDirty, true, 'distant still selected → stay dirty');
  // Medium now resident, distant still selected → hold medium (no disappearance).
  const farHold = state.skinSelected(farSel, bones, world);
  assert.equal(farHold.level, 'medium');
  assert.equal(farHold.reason, 'holding-resident-until-upload');
  const holdDraw = state.packetForDraw(farHold);
  assert.equal(holdDraw.skipDraw, false);
  assert.equal(holdDraw.level, 'medium');
  assert.equal(holdDraw.triangleCount, 24000);
  assert.equal(holdDraw.vertexCount, 21004);
  assert.equal(holdDraw.consumers.shadow, 'full');
  assert.equal(holdDraw.consumers.optical, 'full');

  const secondUpload = state.getRasterMeshUpload({ color: 'x' });
  assert.equal(secondUpload.lodLevel, 'distant');
  const markedDistant = state.markUploaded(secondUpload.lodLevel);
  assert.equal(markedDistant.invalidateMotion, true);
  assert.equal(markedDistant.meshUploadDirty, false);
  const farCommitted = state.skinSelected(farSel, bones, world);
  assert.equal(state.packetForDraw(farCommitted).level, 'distant');
  assert.equal(state.packetForDraw(farCommitted).triangleCount, 8000);
});

test('character-pass stages buffers/textures and rolls back resident on buffer failure', async () => {
  const destroyed = [];
  let indexCreates = 0;
  const device = {
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer(descriptor) {
      const isIndex = (descriptor.usage & 2) === 2;
      if (isIndex) {
        indexCreates += 1;
        // First upload commits; fail staging the replacement index buffer.
        if (indexCreates === 2) throw new Error('mock-buffer-oom');
      }
      const buf = {
        ...descriptor,
        destroyed: 0,
        destroy() { this.destroyed++; destroyed.push('buffer'); },
      };
      return buf;
    },
    createTexture: () => ({
      createView: () => ({}),
      destroy() { destroyed.push('texture'); },
    }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async (descriptor) => descriptor,
    queue: { writeBuffer() {} },
  };
  const window = { EngineCharacterShaders: { surface: 'surface-fixture', shadow: 'shadow-fixture' } };
  vm.runInNewContext(readFileSync(join(root, 'rhi/character-pass.js'), 'utf8'), {
    window, Float32Array, Uint16Array, Uint32Array, performance: { now: () => 0 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 },
    Image: class {
      set src(_url) { queueMicrotask(() => this.onload?.()); }
    },
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  });
  // Bypass real image decode: stub load path via external texture views.
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm');
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });

  await pass.uploadMesh({
    vertexCount: 3,
    indexCount: 3,
    indices: new Uint16Array([0, 1, 2]),
    lodLevel: 'full',
  });
  assert.equal(pass.getResidentLodLevel(), 'full');
  assert.equal(pass.ready, true);
  const destroyedAfterFirst = destroyed.length;

  await assert.rejects(
    () => pass.uploadMesh({
      vertexCount: 6,
      indexCount: 6,
      indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
      lodLevel: 'medium',
    }),
    /mock-buffer-oom/,
  );
  // Resident metadata unchanged; old topology still renderable.
  assert.equal(pass.getResidentLodLevel(), 'full');
  assert.equal(pass.ready, true);
  // Staged buffers from the failed attempt were disposed (4 vertex attempts before index fail).
  assert.ok(destroyed.length > destroyedAfterFirst);

  const renders = [];
  const encoder = {
    beginRenderPass() {
      const render = { draws: [] };
      renders.push(render);
      return {
        setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {},
        setVertexBuffer() {}, setIndexBuffer() {},
        drawIndexed(count) { render.draws.push(count); },
        end() {},
      };
    },
  };
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const lighting = { sunDir: { x: 0, y: 1, z: 0 }, sunIntensity: 1, ambient: 0.2, exposure: 1 };
  pass.draw(encoder, {}, {}, {
    viewProjMatrix: identity, modelMatrix: identity, prevViewProjMatrix: identity, prevModelMatrix: identity,
    positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6),
    prevPositions: new Float32Array(9), motionValid: true, lodLevel: 'full',
  }, { x: 0, y: 0, width: 4, height: 4 }, lighting, null, null, {});
  assert.deepEqual(renders[0].draws, [3]);
});

test('character-pass disposes staged resources on closed owner mid-texture load', async () => {
  const destroyed = [];
  let textureLoads = 0;
  const device = {
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer(descriptor) {
      return {
        ...descriptor, destroyed: 0,
        destroy() { this.destroyed++; destroyed.push('buffer'); },
      };
    },
    createTexture() {
      return {
        createView: () => ({}),
        destroy() { destroyed.push('texture'); },
      };
    },
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async (descriptor) => descriptor,
    queue: {
      writeBuffer() {},
      copyExternalImageToTexture() {},
    },
  };
  const window = { EngineCharacterShaders: { surface: 'surface-fixture', shadow: 'shadow-fixture' } };
  // Patch loadGPUTexture path by controlling Image + createImageBitmap; close pass after first texture.
  vm.runInNewContext(readFileSync(join(root, 'rhi/character-pass.js'), 'utf8'), {
    window, Float32Array, Uint16Array, Uint32Array, performance: { now: () => 0 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2, COPY_DST: 4 },
    Image: class {
      set src(_url) {
        textureLoads += 1;
        queueMicrotask(() => this.onload?.());
      }
    },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
  });
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm');
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
  await pass.uploadMesh({
    vertexCount: 3, indexCount: 3, indices: new Uint16Array([0, 1, 2]), lodLevel: 'full',
  });
  assert.equal(pass.getResidentLodLevel(), 'full');

  // Second upload without external views so textures stage; dispose mid-flight.
  pass.setTextureViews(null);
  // Force internal texture path: clear external by setting undefined views object fields.
  // setTextureViews with falsy returns early; use empty object to clear externals.
  pass.setTextureViews({
    color: null, normal: null, metallic: null, roughness: null,
  });

  const uploadPromise = pass.uploadMesh({
    vertexCount: 3,
    indexCount: 3,
    indices: new Uint16Array([0, 1, 2]),
    lodLevel: 'distant',
    textures: {
      color: 'color.png', normal: 'normal.png',
      metallic: 'metallic.png', roughness: 'roughness.png',
    },
  });
  // Close immediately so in-flight staging must discard without committing distant.
  pass.dispose();
  await assert.rejects(() => uploadPromise, /closed/);
  assert.equal(pass.closed, true);
  assert.equal(pass.ready, false);
  // Must not have committed distant over the closed owner.
  assert.equal(pass.getResidentLodLevel(), 'full');
  assert.ok(destroyed.includes('buffer'));
});

const SUIT_TEXTURES = Object.freeze({
  color: 'assets/character/suit-color.png',
  normal: 'assets/character/suit-normal.png',
  metallic: 'assets/character/suit-metallic.png',
  roughness: 'assets/character/suit-roughness.png',
});

function createTextureLoadHarness() {
  const destroyed = [];
  const textureDestroyCounts = new Map();
  let textureLoads = 0;
  let materialCreates = 0;
  const device = {
    createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createBuffer(descriptor) {
      return {
        ...descriptor, destroyed: 0,
        destroy() { this.destroyed++; destroyed.push('buffer'); },
      };
    },
    createTexture(descriptor) {
      // Material maps use COPY_DST; 1x1 fallbacks do not.
      const isMaterial = (descriptor.usage & 4) === 4;
      if (isMaterial) materialCreates += 1;
      const label = descriptor.label || (isMaterial ? `material-${materialCreates}` : 'fallback');
      const tex = {
        label,
        createView: () => ({}),
        destroy() {
          const n = (textureDestroyCounts.get(label) || 0) + 1;
          textureDestroyCounts.set(label, n);
          destroyed.push(`texture:${label}`);
        },
      };
      return tex;
    },
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async (descriptor) => descriptor,
    queue: { writeBuffer() {}, copyExternalImageToTexture() {} },
  };
  const window = { EngineCharacterShaders: { surface: 'surface-fixture', shadow: 'shadow-fixture' } };
  vm.runInNewContext(readFileSync(join(root, 'rhi/character-pass.js'), 'utf8'), {
    window, Float32Array, Uint16Array, Uint32Array, performance: { now: () => 0 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2, COPY_DST: 4 },
    Image: class {
      set src(_url) {
        textureLoads += 1;
        queueMicrotask(() => this.onload?.());
      }
    },
    createImageBitmap: async () => ({ width: 2, height: 2, close() {} }),
  });
  return {
    device, window,
    get textureLoads() { return textureLoads; },
    get materialCreates() { return materialCreates; },
    destroyed,
    textureDestroyCounts,
  };
}

test('character-pass reuses identical material textures across LOD topology swaps', async () => {
  const h = createTextureLoadHarness();
  const pass = await h.window.EngineCharacterPass.createWebGPUPass(h.device, 'rgba8unorm');
  await pass.uploadMesh({
    vertexCount: 3, indexCount: 3, indices: new Uint16Array([0, 1, 2]),
    lodLevel: 'full', textures: { ...SUIT_TEXTURES },
  });
  assert.equal(pass.getResidentLodLevel(), 'full');
  assert.equal(h.textureLoads, 4);
  assert.equal(h.materialCreates, 4);
  assert.ok(pass.getResidentMaterialKey());
  const keyAfterFull = pass.getResidentMaterialKey();
  const destroysAfterFull = h.destroyed.filter((d) => d.startsWith('texture:material')).length;

  await pass.uploadMesh({
    vertexCount: 6, indexCount: 6, indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
    lodLevel: 'medium', textures: { ...SUIT_TEXTURES },
  });
  assert.equal(pass.getResidentLodLevel(), 'medium');
  assert.equal(pass.getResidentMaterialKey(), keyAfterFull);
  // No duplicate decode/upload for the same material identity.
  assert.equal(h.textureLoads, 4);
  assert.equal(h.materialCreates, 4);
  assert.equal(
    h.destroyed.filter((d) => d.startsWith('texture:material')).length,
    destroysAfterFull,
    'identical material must not be destroyed on topology commit',
  );

  pass.dispose();
  const materialDestroys = [...h.textureDestroyCounts.entries()]
    .filter(([label]) => label.startsWith('material-'));
  assert.equal(materialDestroys.length, 4);
  for (const [, count] of materialDestroys) assert.equal(count, 1);
});

test('character-pass uploads fresh textures when material identity changes', async () => {
  const h = createTextureLoadHarness();
  const pass = await h.window.EngineCharacterPass.createWebGPUPass(h.device, 'rgba8unorm');
  await pass.uploadMesh({
    vertexCount: 3, indexCount: 3, indices: new Uint16Array([0, 1, 2]),
    lodLevel: 'full', textures: { ...SUIT_TEXTURES },
  });
  const firstKey = pass.getResidentMaterialKey();
  assert.equal(h.textureLoads, 4);

  const changed = {
    ...SUIT_TEXTURES,
    color: 'assets/character/suit-color-v2.png',
  };
  await pass.uploadMesh({
    vertexCount: 6, indexCount: 6, indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
    lodLevel: 'distant', textures: changed,
  });
  assert.equal(pass.getResidentLodLevel(), 'distant');
  assert.notEqual(pass.getResidentMaterialKey(), firstKey);
  assert.equal(h.textureLoads, 8);
  assert.equal(h.materialCreates, 8);
  const materialDestroys = [...h.textureDestroyCounts.entries()]
    .filter(([label]) => label.startsWith('material-'));
  // Previous four maps destroyed exactly once on changed-material commit.
  assert.equal(materialDestroys.length, 4);
  for (const [, count] of materialDestroys) assert.equal(count, 1);

  pass.dispose();
  const afterDispose = [...h.textureDestroyCounts.entries()]
    .filter(([label]) => label.startsWith('material-'));
  assert.equal(afterDispose.length, 8);
  for (const [, count] of afterDispose) assert.equal(count, 1);
});

test('character-pass rollback with reused material keeps resident textures', async () => {
  const h = createTextureLoadHarness();
  let indexCreates = 0;
  const baseCreateBuffer = h.device.createBuffer.bind(h.device);
  h.device.createBuffer = (descriptor) => {
    const isIndex = (descriptor.usage & 2) === 2;
    if (isIndex) {
      indexCreates += 1;
      if (indexCreates === 2) throw new Error('mock-buffer-oom-reuse');
    }
    return baseCreateBuffer(descriptor);
  };
  const pass = await h.window.EngineCharacterPass.createWebGPUPass(h.device, 'rgba8unorm');
  await pass.uploadMesh({
    vertexCount: 3, indexCount: 3, indices: new Uint16Array([0, 1, 2]),
    lodLevel: 'full', textures: { ...SUIT_TEXTURES },
  });
  const key = pass.getResidentMaterialKey();
  const loads = h.textureLoads;
  const materialDestroysBefore = [...h.textureDestroyCounts.values()].reduce((a, b) => a + b, 0);

  await assert.rejects(
    () => pass.uploadMesh({
      vertexCount: 6, indexCount: 6, indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
      lodLevel: 'medium', textures: { ...SUIT_TEXTURES },
    }),
    /mock-buffer-oom-reuse/,
  );
  assert.equal(pass.getResidentLodLevel(), 'full');
  assert.equal(pass.ready, true);
  assert.equal(pass.getResidentMaterialKey(), key);
  assert.equal(h.textureLoads, loads, 'failed identical swap must not reload textures');
  const materialDestroysAfter = [...h.textureDestroyCounts.entries()]
    .filter(([label]) => label.startsWith('material-'))
    .reduce((a, [, c]) => a + c, 0);
  assert.equal(materialDestroysAfter, materialDestroysBefore, 'rollback must not destroy reused materials');
});

test('untrustworthy resident compact skips draw rather than binding mismatched streams', () => {
  const full = makeFullOwnerStreams();
  const state = createCharacterLodRenderState({
    full,
    bindMatrix: full.bind,
    bindMatrixInverse: full.bind,
    enabled: true,
  });
  // No attachPackage → no compact runtimes. Force uploadedLevel to medium via
  // markUploaded only after a select that cannot create runtime → stays full.
  // Simulate missing resident by selecting with readiness but without attach:
  state.markUploaded('full');
  const missing = state.select({ projectedPixelSize: 50 });
  assert.equal(missing.level, 'full');
  assert.equal(missing.reason, 'ready-full-fallback');
  // packetForDraw with a forged compact selection while uploaded is forged-compact
  // without runtime must skip (guard preserved).
  state.markUploaded('medium');
  assert.equal(state.uploadedLevel, 'medium');
  const forged = {
    level: 'distant',
    desired: 'distant',
    fallback: false,
    reason: 'forged',
  };
  const skinned = state.skinSelected(forged, identityBoneMatrices(52), identityMat4());
  assert.equal(skinned.skipDraw, true);
  assert.equal(skinned.reason, 'resident-runtime-missing');
  const draw = state.packetForDraw(skinned);
  assert.equal(draw.skipDraw, true);
  assert.equal(state.mockDispatch(skinned).reachedDraw, false);
});
