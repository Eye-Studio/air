import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  prepareBindSkinData,
  skinVertices,
  maxSkinError,
  SKIN_WEIGHT_THRESHOLD,
} from '../engine/character/skinning.mjs';
import {
  CHARACTER_GPU_SKIN_WEIGHT_THRESHOLD,
  CHARACTER_GPU_SKIN_STATIC_STRIDE_FLOATS,
  CHARACTER_GPU_SKIN_STATIC_STRIDE_BYTES,
  CHARACTER_GPU_SKIN_POSED_STRIDE_FLOATS,
  CHARACTER_GPU_SKIN_POSED_STRIDE_BYTES,
  CHARACTER_GPU_SKIN_FRAME_FLOATS,
  CHARACTER_GPU_SKIN_FRAME_BYTES,
  CHARACTER_GPU_SKIN_WORKGROUP_SIZE,
  CHARACTER_GPU_SKIN_MAX_VERTICES,
  CHARACTER_GPU_SKIN_MAX_BONES,
  packCharacterGpuSkinStatic,
  packCharacterGpuSkinFrame,
  isOwnedCharacterGpuSkinStatic,
  isOwnedCharacterGpuSkinFrame,
  validateCharacterGpuSkinDispatch,
} from '../engine/character/gpu-skinning-packet.mjs';

const identity = () => new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function tinySkinData() {
  return {
    vertexCount: 2,
    bindPositions: new Float32Array([0.1, 0.2, 0.3, 1.0, 0.0, -0.5]),
    bindNormals: new Float32Array([0, 1, 0, 0, 0, 1]),
    skinIndices: new Uint16Array([0, 1, 0, 0, 1, 0, 0, 0]),
    skinWeights: new Float32Array([0.75, 0.25, 0, 0, 1, 0, 0, 0]),
  };
}

function tinyBones() {
  const bones = new Float32Array(32);
  bones.set(identity(), 0);
  const b1 = identity();
  b1[12] = 0.25;
  b1[13] = -0.1;
  b1[14] = 0.05;
  bones.set(b1, 16);
  return bones;
}

/** Host-side interpretation of the packed ABI matching the WGSL kernel order. */
function skinFromPackets(staticPacket, framePacket) {
  const storage = staticPacket.storage;
  const words = staticPacket.words;
  const bones = framePacket.boneMatrices;
  const params = framePacket.params;
  const paramWords = new Uint32Array(params.buffer, params.byteOffset, params.length);
  const bmi = params.subarray(0, 16);
  const mw = params.subarray(16, 32);
  const vertexCount = paramWords[32];
  const boneCount = paramWords[33];
  const threshold = params[36];
  const outPos = new Float32Array(vertexCount * 3);
  const outNorm = new Float32Array(vertexCount * 3);
  const tmp = new Float32Array(3);

  const applyPoint = (m, x, y, z, out) => {
    out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  };
  const applyDir = (m, x, y, z, out) => {
    out[0] = m[0] * x + m[4] * y + m[8] * z;
    out[1] = m[1] * x + m[5] * y + m[9] * z;
    out[2] = m[2] * x + m[6] * y + m[10] * z;
  };

  for (let i = 0; i < vertexCount; i++) {
    const base = i * CHARACTER_GPU_SKIN_STATIC_STRIDE_FLOATS;
    const px = storage[base];
    const py = storage[base + 1];
    const pz = storage[base + 2];
    const nx = storage[base + 4];
    const ny = storage[base + 5];
    const nz = storage[base + 6];
    let skx = 0;
    let sky = 0;
    let skz = 0;
    let snx = 0;
    let sny = 0;
    let snz = 0;
    for (let j = 0; j < 4; j++) {
      const w = storage[base + 8 + j];
      if (w < threshold) continue;
      const boneIndex = words[base + 12 + j];
      if (boneIndex >= boneCount) throw new RangeError('active skin index exceeds boneCount');
      const bm = bones.subarray(boneIndex * 16, boneIndex * 16 + 16);
      applyPoint(bm, px, py, pz, tmp);
      skx += tmp[0] * w;
      sky += tmp[1] * w;
      skz += tmp[2] * w;
      applyDir(bm, nx, ny, nz, tmp);
      snx += tmp[0] * w;
      sny += tmp[1] * w;
      snz += tmp[2] * w;
    }
    applyPoint(bmi, skx, sky, skz, tmp);
    const tbx = tmp[0];
    const tby = tmp[1];
    const tbz = tmp[2];
    applyDir(bmi, snx, sny, snz, tmp);
    const tnx = tmp[0];
    const tny = tmp[1];
    const tnz = tmp[2];
    applyPoint(mw, tbx, tby, tbz, tmp);
    const o = i * 3;
    outPos[o] = tmp[0];
    outPos[o + 1] = tmp[1];
    outPos[o + 2] = tmp[2];
    applyDir(mw, tnx, tny, tnz, tmp);
    const nSquared = tmp[0] * tmp[0] + tmp[1] * tmp[1] + tmp[2] * tmp[2];
    const nLen = nSquared > 0 && Number.isFinite(nSquared)
      ? Math.sqrt(nSquared)
      : (Math.hypot(tmp[0], tmp[1], tmp[2]) || 1);
    outNorm[o] = tmp[0] / nLen;
    outNorm[o + 1] = tmp[1] / nLen;
    outNorm[o + 2] = tmp[2] / nLen;
  }
  return { outPos, outNorm };
}

test('ABI constants and shader contract text', () => {
  assert.ok(CHARACTER_GPU_SKIN_WEIGHT_THRESHOLD >= SKIN_WEIGHT_THRESHOLD);
  const previous = new Float32Array([CHARACTER_GPU_SKIN_WEIGHT_THRESHOLD]);
  new Uint32Array(previous.buffer)[0]--;
  assert.ok(previous[0] < SKIN_WEIGHT_THRESHOLD);
  assert.equal(CHARACTER_GPU_SKIN_STATIC_STRIDE_FLOATS, 16);
  assert.equal(CHARACTER_GPU_SKIN_STATIC_STRIDE_BYTES, 64);
  assert.equal(CHARACTER_GPU_SKIN_POSED_STRIDE_FLOATS, 8);
  assert.equal(CHARACTER_GPU_SKIN_POSED_STRIDE_BYTES, 32);
  assert.equal(CHARACTER_GPU_SKIN_FRAME_FLOATS, 40);
  assert.equal(CHARACTER_GPU_SKIN_FRAME_BYTES, 160);
  assert.equal(CHARACTER_GPU_SKIN_WORKGROUP_SIZE, 64);
  assert.equal(CHARACTER_GPU_SKIN_MAX_VERTICES, 131072);
  assert.equal(CHARACTER_GPU_SKIN_MAX_BONES, 512);

  const wgsl = readFileSync(
    fileURLToPath(new URL('../shaders/compute/character-skinning.wgsl', import.meta.url)),
    'utf8',
  );
  assert.match(wgsl, /@group\(0\) @binding\(0\)/);
  assert.match(wgsl, /@group\(0\) @binding\(1\)/);
  assert.match(wgsl, /@group\(0\) @binding\(2\)/);
  assert.match(wgsl, /@group\(0\) @binding\(3\)/);
  assert.match(wgsl, /@workgroup_size\(64\)/);
  assert.match(wgsl, /fn characterSkin/);
  assert.doesNotMatch(wgsl, /bindMatrix[^I]/);
});

test('static pack owns snapshot; mutable source identity is not ownership', () => {
  const skin = tinySkinData();
  const a = packCharacterGpuSkinStatic(skin, { revision: 1, boneCapacity: 2 });
  const b = packCharacterGpuSkinStatic(skin, { revision: 2, boneCapacity: 2 });
  assert.equal(isOwnedCharacterGpuSkinStatic(a), true);
  assert.equal(isOwnedCharacterGpuSkinStatic(b), true);
  assert.notEqual(a, b);
  assert.equal(a.revision, 1);
  assert.equal(b.revision, 2);

  skin.bindPositions[0] = 99;
  skin.skinWeights[0] = 0;
  skin.skinIndices[0] = 1;
  const snap = a.storage;
  assert.equal(snap[0], Math.fround(0.1));
  assert.equal(snap[8], Math.fround(0.75));
  assert.equal(a.words[12], 0);

  snap[0] = -1;
  assert.equal(a.storage[0], Math.fround(0.1));

  assert.equal(isOwnedCharacterGpuSkinStatic({
    revision: 1,
    vertexCount: 2,
    storage: skin.bindPositions,
  }), false);
});

test('frame pack copies bones/transforms and refuses mutable-array identity', () => {
  const bones = tinyBones();
  const bmi = identity();
  const mw = identity();
  mw[12] = 2;
  const skin = tinySkinData();
  const staticPacket = packCharacterGpuSkinStatic(skin, { revision: 3, boneCapacity: 2 });
  const frame = packCharacterGpuSkinFrame({
    revision: 7,
    boneMatrices: bones,
    bindMatrixInverse: bmi,
    matrixWorld: mw,
    vertexCount: 2,
    boneCount: 2,
    vertexCapacity: 2,
    boneCapacity: 2,
    staticPacket,
  });
  assert.equal(isOwnedCharacterGpuSkinFrame(frame), true);
  bones[28] = 50;
  mw[12] = 99;
  assert.equal(frame.boneMatrices[28], Math.fround(0.25));
  assert.equal(frame.params[16 + 12], 2);
  const params = frame.params;
  params[36] = 0;
  assert.equal(frame.params[36], CHARACTER_GPU_SKIN_WEIGHT_THRESHOLD);
});

test('packed ABI host oracle matches skinVertices on tiny mesh', () => {
  const skin = tinySkinData();
  const bones = tinyBones();
  const bmi = identity();
  const mw = identity();
  mw[0] = 0.5;
  mw[5] = 0.5;
  mw[10] = 0.5;
  mw[12] = 0.1;
  const staticPacket = packCharacterGpuSkinStatic(skin, {
    revision: 1,
    boneCapacity: 2,
    vertexCapacity: 4,
  });
  const frame = packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: bones,
    bindMatrixInverse: bmi,
    matrixWorld: mw,
    vertexCount: 2,
    boneCount: 2,
    vertexCapacity: 4,
    boneCapacity: 2,
    staticPacket,
  });
  assert.equal(validateCharacterGpuSkinDispatch(staticPacket, frame, 4 * 8), true);

  const refPos = new Float32Array(6);
  const refNorm = new Float32Array(6);
  skinVertices(skin, bones, bmi, mw, refPos, refNorm);
  const { outPos, outNorm } = skinFromPackets(staticPacket, frame);
  const { maxPos, maxNorm } = maxSkinError(refPos, refNorm, outPos, outNorm, 2);
  assert.equal(maxPos, 0);
  assert.equal(maxNorm, 0);
});

test('packer refuses bad revisions, counts, affine, f32, and bone indices', () => {
  const skin = tinySkinData();
  assert.throws(
    () => packCharacterGpuSkinStatic(skin, { boneCapacity: 2 }),
    /explicit revision/,
  );
  assert.throws(
    () => packCharacterGpuSkinStatic(skin, { revision: 1.5, boneCapacity: 2 }),
    /safe integer/,
  );
  assert.throws(
    () => packCharacterGpuSkinStatic(skin, { revision: 1, boneCapacity: 0 }),
    /boneCapacity/,
  );

  const badIdx = tinySkinData();
  badIdx.skinIndices[1] = 9;
  assert.throws(
    () => packCharacterGpuSkinStatic(badIdx, { revision: 1, boneCapacity: 2 }),
    /skin index/,
  );

  const staticPacket = packCharacterGpuSkinStatic(skin, { revision: 1, boneCapacity: 2 });
  const bones = tinyBones();
  const nonF32Mat = Array.from(identity());
  nonF32Mat[0] = 1 + Number.EPSILON;
  assert.throws(() => packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: bones,
    bindMatrixInverse: nonF32Mat,
    matrixWorld: identity(),
    vertexCount: 2,
    boneCount: 2,
    vertexCapacity: 2,
    boneCapacity: 2,
    staticPacket,
  }), /f32-representable/);

  const projective = identity();
  projective[15] = 2;
  assert.throws(() => packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: bones,
    bindMatrixInverse: projective,
    matrixWorld: identity(),
    vertexCount: 2,
    boneCount: 2,
    vertexCapacity: 2,
    boneCapacity: 2,
    staticPacket,
  }), /affine/);

  const nonFiniteBone = tinyBones();
  nonFiniteBone[0] = NaN;
  assert.throws(() => packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: nonFiniteBone,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount: 2,
    boneCount: 2,
    vertexCapacity: 2,
    boneCapacity: 2,
    staticPacket,
  }), /finite/);

  assert.throws(() => packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: bones,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount: 3,
    boneCount: 2,
    vertexCapacity: 3,
    boneCapacity: 2,
    staticPacket,
  }), /match owned static/);

  assert.throws(
    () => validateCharacterGpuSkinDispatch(staticPacket, { revision: 1 }, 16),
    /owned frame/,
  );
  const frame = packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: bones,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount: 2,
    boneCount: 2,
    vertexCapacity: 2,
    boneCapacity: 2,
    staticPacket,
  });
  assert.throws(
    () => validateCharacterGpuSkinDispatch(staticPacket, frame, 8),
    /posed output capacity/,
  );
});

test('weight below threshold is skipped without renormalization in packed oracle', () => {
  const skin = {
    vertexCount: 1,
    bindPositions: new Float32Array([1, 0, 0]),
    bindNormals: new Float32Array([0, 1, 0]),
    skinIndices: new Uint16Array([0, 1, 0, 0]),
    skinWeights: new Float32Array([1e-4 - 1e-8, 1, 0, 0]),
  };
  // First weight is below threshold after f32 round-trip if needed; force exact.
  skin.skinWeights[0] = Math.fround(1e-5);
  const bones = tinyBones();
  const staticPacket = packCharacterGpuSkinStatic(skin, { revision: 1, boneCapacity: 2 });
  const frame = packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: bones,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount: 1,
    boneCount: 2,
    vertexCapacity: 1,
    boneCapacity: 2,
    staticPacket,
  });
  const refPos = new Float32Array(3);
  const refNorm = new Float32Array(3);
  skinVertices(skin, bones, identity(), identity(), refPos, refNorm);
  const { outPos, outNorm } = skinFromPackets(staticPacket, frame);
  assert.deepEqual(outPos, refPos);
  assert.deepEqual(outNorm, refNorm);
  // Bone0 translation unused; only bone1 offset applies at weight 1.
  assert.equal(outPos[0], 1.25);
});

test('prepareBindSkinData path packs without reinterpreting bind normals', () => {
  const geo = {
    attributes: {
      position: { count: 1, itemSize: 3, array: new Float32Array([0, 1, 0]), getComponent(i, c) { return this.array[i * 3 + c]; } },
      normal: { count: 1, itemSize: 3, array: new Float32Array([0, 0, 1]), getComponent(i, c) { return this.array[i * 3 + c]; } },
      skinIndex: { count: 1, itemSize: 4, array: new Float32Array([0, 0, 0, 0]), getComponent(i, c) { return this.array[i * 4 + c]; } },
      skinWeight: { count: 1, itemSize: 4, array: new Float32Array([1, 0, 0, 0]), getComponent(i, c) { return this.array[i * 4 + c]; } },
    },
  };
  const bind = identity();
  bind[12] = 3;
  const prepared = prepareBindSkinData(geo, bind);
  const packed = packCharacterGpuSkinStatic(prepared, { revision: 9, boneCapacity: 1 });
  // Point-style bind on normal includes translation then normalize — already in prepared.
  assert.equal(packed.storage[0], 3);
  assert.equal(packed.storage[1], 1);
  assert.ok(Math.abs(packed.storage[4] - prepared.bindNormals[0]) < 1e-7);
});

test('threshold boundary follows the independent CPU active set', () => {
  const skin = tinySkinData();
  skin.skinWeights[0] = Math.fround(SKIN_WEIGHT_THRESHOLD);
  const staticPacket = packCharacterGpuSkinStatic(skin, { revision: 1, boneCapacity: 2 });
  const input = { revision: 1, boneMatrices: tinyBones(), bindMatrixInverse: identity(),
    matrixWorld: identity(), vertexCount: 2, boneCount: 2, vertexCapacity: 2, boneCapacity: 2, staticPacket };
  for (const threshold of [SKIN_WEIGHT_THRESHOLD, 0, 0.25, 0.25 + Number.EPSILON]) {
    const frame = packCharacterGpuSkinFrame({ ...input, weightThreshold: threshold });
    for (const w of skin.skinWeights) assert.equal(w >= frame.weightThreshold, w >= threshold);
  }
  const refPos = new Float32Array(6), refNorm = new Float32Array(6);
  skinVertices(skin, input.boneMatrices, input.bindMatrixInverse, input.matrixWorld, refPos, refNorm);
  assert.deepEqual(skinFromPackets(staticPacket, packCharacterGpuSkinFrame(input)).outPos, refPos);
});

test('active missing bones and unsafe intermediate arithmetic fail before dispatch', () => {
  const skin = tinySkinData();
  const staticPacket = packCharacterGpuSkinStatic(skin, { revision: 1, boneCapacity: 2 });
  const input = { revision: 1, boneMatrices: tinyBones(), bindMatrixInverse: identity(),
    matrixWorld: identity(), vertexCount: 2, boneCount: 2, vertexCapacity: 2, boneCapacity: 2 };
  assert.throws(() => packCharacterGpuSkinFrame({ ...input, boneCount: 1, staticPacket }), /active skin index/);
  const unpaired = packCharacterGpuSkinFrame({ ...input, boneCount: 1 });
  assert.throws(() => validateCharacterGpuSkinDispatch(staticPacket, unpaired, 16), /active skin index/);
  skin.bindPositions[0] = Math.fround(1e30);
  skin.skinWeights[0] = Math.fround(1e20);
  const huge = packCharacterGpuSkinStatic(skin, { revision: 2, boneCapacity: 2 });
  assert.throws(() => packCharacterGpuSkinFrame({ ...input, staticPacket: huge }), /safe f32 budget/);
  const normal = tinySkinData(); normal.bindPositions.fill(0);
  const safe = packCharacterGpuSkinStatic(normal, { revision: 3, boneCapacity: 2 });
  const world = identity(); world[0] = world[5] = world[10] = Math.fround(1e20);
  assert.doesNotThrow(() => packCharacterGpuSkinFrame({ ...input, matrixWorld: world, staticPacket: safe }));
  normal.skinWeights.fill(0); normal.skinIndices.fill(1);
  const inactive = packCharacterGpuSkinStatic(normal, { revision: 4, boneCapacity: 2 });
  assert.doesNotThrow(() => packCharacterGpuSkinFrame({ ...input, boneCount: 1, staticPacket: inactive }));
  assert.throws(() => packCharacterGpuSkinFrame({ ...input, weightThreshold: NaN }), /weightThreshold/);
});
