import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CHARACTER_GPU_GEOMETRY_UNIFORM_U32,
  CHARACTER_GPU_GEOMETRY_UNIFORM_BYTES,
  CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE,
  CHARACTER_GPU_GEOMETRY_MAX_VERTICES,
  CHARACTER_GPU_GEOMETRY_POSED_STRIDE_FLOATS,
  CHARACTER_GPU_GEOMETRY_POSED_STRIDE_BYTES,
  CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_FLOATS,
  CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_BYTES,
  CHARACTER_GPU_GEOMETRY_REFIT_FLOATS_PER_VERTEX,
  CHARACTER_GPU_GEOMETRY_REFIT_BYTES_PER_VERTEX,
  CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_U32,
  CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_BYTES,
  CHARACTER_GPU_GEOMETRY_SUPPORT_FINAL_VEC4,
  CHARACTER_GPU_GEOMETRY_ADMISSION_WORDS,
  CHARACTER_GPU_GEOMETRY_ADMISSION_BYTES,
  characterGpuGeometryDispatchCount,
  characterGpuGeometryPackGroupCount,
  characterGpuGeometryRasterFloatCount,
  characterGpuGeometryRasterByteLength,
  characterGpuGeometryRefitFloatCount,
  characterGpuGeometryRefitByteLength,
  characterGpuGeometryMetadataByteLength,
  characterGpuGeometrySupportFloatCount,
  characterGpuGeometryAdmissionSeed,
  packCharacterGpuGeometryMetadata,
  packCharacterGpuGeometryParams,
  isOwnedCharacterGpuGeometryMetadata,
  isOwnedCharacterGpuGeometryParams,
  validateCharacterGpuGeometryDispatch,
} from '../engine/character/gpu-geometry-packet.mjs';

/** Independent host ABI oracle: compact remap → raster48B and full → refit20N. */
function expectGeometryPackCpu({
  currentPos, currentNrm, previousPos, uvs, remaps,
  fullCount, compactCount, motionValid,
}) {
  const raster = new Float32Array(compactCount * CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_FLOATS);
  const refit = new Float32Array(fullCount * CHARACTER_GPU_GEOMETRY_REFIT_FLOATS_PER_VERTEX);
  for (let i = 0; i < fullCount; i++) {
    const p = i * 3;
    refit[p] = currentPos[p];
    refit[p + 1] = currentPos[p + 1];
    refit[p + 2] = currentPos[p + 2];
    const u = fullCount * 3 + i * 2;
    refit[u] = uvs[i * 2];
    refit[u + 1] = uvs[i * 2 + 1];
  }
  for (let i = 0; i < compactCount; i++) {
    const src = remaps[i];
    const p = src * 3;
    const o = i * CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_FLOATS;
    raster[o] = currentPos[p];
    raster[o + 1] = currentPos[p + 1];
    raster[o + 2] = currentPos[p + 2];
    raster[o + 3] = currentNrm[p];
    raster[o + 4] = currentNrm[p + 1];
    raster[o + 5] = currentNrm[p + 2];
    raster[o + 6] = uvs[src * 2];
    raster[o + 7] = uvs[src * 2 + 1];
    const prev = motionValid ? previousPos : currentPos;
    raster[o + 8] = prev[p];
    raster[o + 9] = prev[p + 1];
    raster[o + 10] = prev[p + 2];
    raster[o + 11] = 0;
  }
  return { raster, refit };
}

function packMeta(overrides = {}) {
  const fullCount = overrides.fullCount ?? 3;
  const compactCount = overrides.compactCount ?? 2;
  return packCharacterGpuGeometryMetadata({
    revision: 1,
    fullCount,
    compactCount,
    sourceCapacity: overrides.sourceCapacity ?? fullCount,
    remaps: overrides.remaps ?? new Uint32Array([2, 0]),
    uvs: overrides.uvs ?? new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
    ...overrides,
  });
}

function packParams(meta, overrides = {}) {
  return packCharacterGpuGeometryParams({
    revision: 1,
    fullCount: meta.fullCount,
    compactCount: meta.compactCount,
    sourceCapacity: meta.sourceCapacity,
    supportGroupCount: Math.ceil(meta.fullCount / 64),
    currentEpoch: 7,
    previousEpoch: 6,
    motionValid: 1,
    metadataPacket: meta,
    ...overrides,
  });
}

test('ABI constants and shader contract text', () => {
  assert.equal(CHARACTER_GPU_GEOMETRY_UNIFORM_U32, 8);
  assert.equal(CHARACTER_GPU_GEOMETRY_UNIFORM_BYTES, 32);
  assert.equal(CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE, 64);
  assert.equal(CHARACTER_GPU_GEOMETRY_MAX_VERTICES, 131072);
  assert.equal(CHARACTER_GPU_GEOMETRY_POSED_STRIDE_FLOATS, 8);
  assert.equal(CHARACTER_GPU_GEOMETRY_POSED_STRIDE_BYTES, 32);
  assert.equal(CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_FLOATS, 12);
  assert.equal(CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_BYTES, 48);
  assert.equal(CHARACTER_GPU_GEOMETRY_REFIT_FLOATS_PER_VERTEX, 5);
  assert.equal(CHARACTER_GPU_GEOMETRY_REFIT_BYTES_PER_VERTEX, 20);
  assert.equal(CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_U32, 4);
  assert.equal(CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_BYTES, 16);
  assert.equal(CHARACTER_GPU_GEOMETRY_SUPPORT_FINAL_VEC4, 6);
  assert.equal(CHARACTER_GPU_GEOMETRY_ADMISSION_WORDS, 4);
  assert.equal(CHARACTER_GPU_GEOMETRY_ADMISSION_BYTES, 16);
  assert.equal(characterGpuGeometryDispatchCount(3, 2), 3);
  assert.equal(characterGpuGeometryPackGroupCount(65, 10), 2);
  assert.equal(characterGpuGeometryRasterFloatCount(2), 24);
  assert.equal(characterGpuGeometryRasterByteLength(2), 96);
  assert.equal(characterGpuGeometryRefitFloatCount(3), 15);
  assert.equal(characterGpuGeometryRefitByteLength(3), 60);
  assert.equal(characterGpuGeometryMetadataByteLength(3), 48);
  assert.equal(characterGpuGeometrySupportFloatCount(1), 28);

  const wgsl = readFileSync(
    fileURLToPath(new URL('../shaders/compute/character-geometry-pack.wgsl', import.meta.url)),
    'utf8',
  );
  for (let b = 0; b <= 7; b++) {
    assert.match(wgsl, new RegExp(`@group\\(0\\) @binding\\(${b}\\)`));
  }
  assert.match(wgsl, /@workgroup_size\(64\)/);
  assert.match(wgsl, /fn characterGeometryPack/);
  assert.match(wgsl, /fn characterGeometryFinalize/);
  assert.match(wgsl, /array<atomic<u32>>/);
  assert.match(wgsl, /atomicAdd\(&admission\[3\]/);
  assert.match(wgsl, /atomicOr\(&admission\[2\]/);
  assert.match(wgsl, /atomicStore\(&admission\[1\]/);
  assert.doesNotMatch(wgsl, /modelMatrix\s*\*/);
});

test('independent numerical ABI offsets: metadata UV bits, uniform words, output sizes', () => {
  const uvs = new Float32Array([0.25, -0.5, 1.0, 0.0, 0.125, 0.875]);
  const remaps = new Uint32Array([1, 1]); // duplicate remap allowed
  const meta = packMeta({ fullCount: 3, compactCount: 2, remaps, uvs, sourceCapacity: 4 });
  assert.equal(isOwnedCharacterGpuGeometryMetadata(meta), true);
  assert.equal(meta.byteLength, 64);
  assert.equal(meta.rasterByteLength, 96);
  assert.equal(meta.refitByteLength, 60);

  const words = meta.words;
  assert.equal(words[0], 1); // compact0 → src1
  assert.equal(words[4], 1); // compact1 → src1 duplicate
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = 0.25; assert.equal(words[1], u32[0]);
  f32[0] = -0.5; assert.equal(words[2], u32[0]);
  f32[0] = 1.0; assert.equal(words[5], u32[0]); // full vertex1 UV.x at metadata[1]
  assert.equal(words[3], 0);
  assert.equal(words[7], 0);

  // Capacity tail stays zeroed (host-owned padding slots).
  assert.equal(words[12], 0);
  assert.equal(words[15], 0);

  const params = packParams(meta, { currentEpoch: 17, previousEpoch: 16, motionValid: 0 });
  assert.equal(isOwnedCharacterGpuGeometryParams(params), true);
  const pw = params.words;
  assert.equal(pw[0], 3);
  assert.equal(pw[1], 2);
  assert.equal(pw[2], 4);
  assert.equal(pw[3], 1);
  assert.equal(pw[4], 17);
  assert.equal(pw[5], 16);
  assert.equal(pw[6], 0);
  assert.equal(pw[7], 0);
  assert.equal(params.byteLength, 32);
  assert.equal(params.dispatchCount, 3);
  assert.equal(params.supportFloatCount, 28);

  const seed = characterGpuGeometryAdmissionSeed(17);
  assert.deepEqual(Array.from(seed), [17, 1, 0, 0]);
});

test('alias safety: owned packets copy storage; foreign objects are not branded', () => {
  const uvs = new Float32Array([0, 0, 1, 1, 0.5, 0.5]);
  const remaps = new Uint32Array([0, 2]);
  const meta = packMeta({ uvs, remaps });
  const snap = meta.storage;
  uvs[0] = 9;
  remaps[0] = 99;
  snap[0] = 123;
  assert.equal(meta.storage[0], 0);
  f32BitEqual(meta.words[1], 0);

  const params = packParams(meta);
  const pw = params.params;
  pw[0] = 999;
  assert.equal(params.params[0], 3);
  assert.equal(isOwnedCharacterGpuGeometryMetadata({ revision: 1 }), false);
  assert.equal(isOwnedCharacterGpuGeometryParams({ revision: 1 }), false);
});

function f32BitEqual(bits, value) {
  const f = new Float32Array([value]);
  const u = new Uint32Array(f.buffer);
  assert.equal(bits, u[0]);
}

test('packer refuses malformed counts, UV, remap, epoch, motion, overflow', () => {
  assert.throws(() => packCharacterGpuGeometryMetadata({
    fullCount: 1, compactCount: 1, remaps: new Uint32Array([0]), uvs: new Float32Array([0, 0]),
  }), /explicit revision/);

  assert.throws(() => packMeta({ compactCount: 0 }), /compactCount/);
  assert.throws(() => packMeta({ compactCount: 4 }), /compactCount/);
  assert.throws(() => packMeta({ remaps: new Uint32Array([0]) }), /remaps length/);
  assert.throws(() => packMeta({ remaps: new Uint32Array([2, 3]) }), /remap\[1\]/);
  assert.throws(() => packMeta({
    uvs: new Float32Array([0, 0, 1, 1, NaN, 0]),
  }), /finite/);
  assert.throws(() => packMeta({
    uvs: new Float32Array([0, 0, 1, 1, Infinity, 0]),
  }), /finite/);
  assert.throws(() => packMeta({ sourceCapacity: 2 }), /sourceCapacity/);

  const meta = packMeta();
  assert.throws(() => packCharacterGpuGeometryParams({
    fullCount: 3, compactCount: 2, sourceCapacity: 3, supportGroupCount: 1,
    currentEpoch: 1, previousEpoch: 0, motionValid: 1,
  }), /explicit revision/);
  assert.throws(() => packParams(meta, { supportGroupCount: 2 }), /supportGroupCount/);
  assert.throws(() => packParams(meta, { currentEpoch: -1 }), /poseEpoch/);
  assert.throws(() => packParams(meta, { previousEpoch: 0x1000000 }), /poseEpoch/);
  assert.throws(() => packParams(meta, { motionValid: 2 }), /motionValid/);
  assert.throws(() => packParams(meta, {
    metadataPacket: { fullCount: 3, compactCount: 2, sourceCapacity: 3 },
  }), /owned immutable metadata/);

  assert.throws(
    () => validateCharacterGpuGeometryDispatch({ revision: 1 }, { revision: 1 }, {}),
    /owned geometry metadata/,
  );
  const params = packParams(meta);
  assert.throws(() => validateCharacterGpuGeometryDispatch(meta, params, {
    currentFloatCapacity: 8,
    previousFloatCapacity: params.posedFloatCapacity,
    supportFloatCapacity: params.supportFloatCount,
    rasterFloatCapacity: params.rasterFloatCount,
    refitFloatCapacity: params.refitFloatCount,
  }), /current posed capacity/);

  assert.equal(validateCharacterGpuGeometryDispatch(meta, params, {
    currentFloatCapacity: params.posedFloatCapacity,
    previousFloatCapacity: params.posedFloatCapacity,
    supportFloatCapacity: params.supportFloatCount,
    rasterFloatCapacity: params.rasterFloatCount,
    refitFloatCapacity: params.refitFloatCount,
    admissionWordCapacity: 4,
    maxWorkgroupsPerDimension: 65535,
  }), true);

  const motionOff = packParams(meta, { motionValid: 0 });
  assert.equal(validateCharacterGpuGeometryDispatch(meta, motionOff, {
    currentFloatCapacity: motionOff.posedFloatCapacity,
    previousFloatCapacity: 0,
    supportFloatCapacity: motionOff.supportFloatCount,
    rasterFloatCapacity: motionOff.rasterFloatCount,
    refitFloatCapacity: motionOff.refitFloatCount,
  }), true);

  assert.throws(() => validateCharacterGpuGeometryDispatch(meta, params, {
    currentFloatCapacity: params.posedFloatCapacity,
    previousFloatCapacity: params.posedFloatCapacity,
    supportFloatCapacity: params.supportFloatCount,
    rasterFloatCapacity: params.rasterFloatCount,
    refitFloatCapacity: params.refitFloatCount,
    maxWorkgroupsPerDimension: 0,
  }), /maxWorkgroupsPerDimension/);
});

test('CPU ABI oracle: motionValid copies previous; invalid motion uses current as previous', () => {
  const fullCount = 3;
  const compactCount = 2;
  const remaps = new Uint32Array([2, 0]);
  const uvs = new Float32Array([
    Math.fround(0.1), Math.fround(0.2), Math.fround(0.3),
    Math.fround(0.4), Math.fround(0.5), Math.fround(0.6),
  ]);
  const currentPos = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const currentNrm = new Float32Array([0, 1, 0, 1, 0, 0, 0, 0, 1]);
  const previousPos = new Float32Array([10, 11, 12, 13, 14, 15, 16, 17, 18]);

  const withMotion = expectGeometryPackCpu({
    currentPos, currentNrm, previousPos, uvs, remaps, fullCount, compactCount, motionValid: true,
  });
  assert.equal(withMotion.raster[0], 7);
  assert.equal(withMotion.raster[8], 16); // previous of src2
  assert.equal(withMotion.raster[12], 1);
  assert.equal(withMotion.raster[20], 10); // previous of src0
  assert.equal(withMotion.raster[23], 0);
  assert.equal(withMotion.refit[0], 1);
  assert.equal(withMotion.refit[9], Math.fround(0.1)); // UV after XYZ block
  assert.equal(withMotion.refit[14], Math.fround(0.6));

  const noMotion = expectGeometryPackCpu({
    currentPos, currentNrm, previousPos, uvs, remaps, fullCount, compactCount, motionValid: false,
  });
  assert.equal(noMotion.raster[8], 7);
  assert.equal(noMotion.raster[20], 1);

  // Actor model must not participate in packing sizes/oracle (identity transform not applied).
  const meta = packMeta({ fullCount, compactCount, remaps, uvs });
  const params = packParams(meta, { motionValid: 1 });
  assert.equal(params.refitByteLength, fullCount * 20);
  assert.equal(params.rasterByteLength, compactCount * 48);
});

test('admission seed and finalize contract: omitted pack / invalid cannot publish success', () => {
  const seed = characterGpuGeometryAdmissionSeed(3);
  assert.equal(seed[1], 1);
  assert.throws(() => characterGpuGeometryAdmissionSeed(-1), /poseEpoch/);

  const wgsl = readFileSync(
    fileURLToPath(new URL('../shaders/compute/character-geometry-pack.wgsl', import.meta.url)),
    'utf8',
  );
  assert.match(wgsl, /processed == fullCount/);
  assert.match(wgsl, /seededStatus == 1u/);
  assert.match(wgsl, /invalid == 0u/);
  assert.match(wgsl, /select\(1u, 0u, ok == 1u\)/);
  // Homogeneous-w misuse guard: epoch compared via bitcast f32(epoch), normal.w zero bits.
  assert.match(wgsl, /bitcast<u32>\(v\.position\.w\) != bitcast<u32>\(f32\(epoch\)\)/);
  assert.match(wgsl, /geomZeroBits\(v\.normal\.w\)/);
});
