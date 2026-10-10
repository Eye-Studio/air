import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CHARACTER_GPU_SUPPORT_UNIFORM_FLOATS,
  CHARACTER_GPU_SUPPORT_UNIFORM_BYTES,
  CHARACTER_GPU_SUPPORT_WORKGROUP_SIZE,
  CHARACTER_GPU_SUPPORT_MAX_VERTICES,
  CHARACTER_GPU_SUPPORT_POSED_STRIDE_FLOATS,
  CHARACTER_GPU_SUPPORT_POSED_STRIDE_BYTES,
  CHARACTER_GPU_SUPPORT_FINAL_VEC4_COUNT,
  CHARACTER_GPU_SUPPORT_NORMAL_OFFSET,
  characterGpuSupportGroupCount,
  characterGpuSupportOutputVec4Count,
  characterGpuSupportOutputFloatCount,
  packCharacterGpuSupportUniform,
  isOwnedCharacterGpuSupportUniform,
  validateCharacterGpuSupportDispatch,
} from '../engine/character/gpu-support-packet.mjs';

/**
 * Independent CPU expected formulas (f32-oriented) for tests/fixtures.
 * Uses posed positions/normals and the packed uniform ABI, not a GPU readback.
 */
function expectCharacterGpuSupportCpu(posedPositions, posedNormals, uniformPacket) {
  if (!isOwnedCharacterGpuSupportUniform(uniformPacket)) {
    throw new TypeError('owned support uniform packet required');
  }
  const { vertexCount, headlampIndex, grounded, normalOffset, targetFootHeight, groupCount } = uniformPacket;
  if (!(posedPositions instanceof Float32Array) || posedPositions.length < vertexCount * 3) {
    throw new RangeError('posedPositions length must cover vertexCount*3');
  }
  if (!(posedNormals instanceof Float32Array) || posedNormals.length < vertexCount * 3) {
    throw new RangeError('posedNormals length must cover vertexCount*3');
  }
  const m = uniformPacket.params.subarray(0, 16);
  const up = { x: uniformPacket.params[16], y: uniformPacket.params[17], z: uniformPacket.params[18] };

  const hx = m[0] * up.x + m[1] * up.y + m[2] * up.z;
  const hy = m[4] * up.x + m[5] * up.y + m[6] * up.z;
  const hz = m[8] * up.x + m[9] * up.y + m[10] * up.z;
  const ht = m[12] * up.x + m[13] * up.y + m[14] * up.z;

  let minHeight = Infinity;
  let status = 0;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const px = posedPositions[o];
    const py = posedPositions[o + 1];
    const pz = posedPositions[o + 2];
    if (![px, py, pz, hx, hy, hz, ht].every(Number.isFinite)) {
      status = 1;
      continue;
    }
    const ax = hx * px;
    const ay = hy * py;
    const az = hz * pz;
    const h = ax + ay + az + ht;
    if (![ax, ay, az, h].every(Number.isFinite)) {
      status = 1;
      continue;
    }
    minHeight = Math.min(minHeight, h);
  }
  if (status !== 0 || !Number.isFinite(minHeight)) {
    return {
      status: 1,
      minHeight: Number.isFinite(minHeight) ? minHeight : 0,
      delta: 0,
      model: new Float32Array(16),
      headlamp: new Float32Array(4),
      groupCount,
      partialNeutral: true,
    };
  }

  let delta = 0;
  if (grounded) {
    const raw = targetFootHeight - minHeight;
    if (!Number.isFinite(raw)) {
      return {
        status: 1,
        minHeight,
        delta: 0,
        model: new Float32Array(16),
        headlamp: new Float32Array(4),
        groupCount,
        partialNeutral: true,
      };
    }
    delta = Math.max(raw, 0);
  }

  const model = new Float32Array(m);
  if (delta > 0) {
    model[12] += up.x * delta;
    model[13] += up.y * delta;
    model[14] += up.z * delta;
    if (![model[12], model[13], model[14]].every(Number.isFinite)) {
      return {
        status: 1,
        minHeight,
        delta: 0,
        model: new Float32Array(16),
        headlamp: new Float32Array(4),
        groupCount,
        partialNeutral: true,
      };
    }
  }

  const i = headlampIndex * 3;
  const lx = posedPositions[i] + posedNormals[i] * normalOffset;
  const ly = posedPositions[i + 1] + posedNormals[i + 1] * normalOffset;
  const lz = posedPositions[i + 2] + posedNormals[i + 2] * normalOffset;
  if (![lx, ly, lz, posedNormals[i], posedNormals[i + 1], posedNormals[i + 2]].every(Number.isFinite)) {
    return {
      status: 1,
      minHeight,
      delta: 0,
      model: new Float32Array(16),
      headlamp: new Float32Array(4),
      groupCount,
      partialNeutral: true,
    };
  }
  const headlamp = new Float32Array([
    model[0] * lx + model[4] * ly + model[8] * lz + model[12],
    model[1] * lx + model[5] * ly + model[9] * lz + model[13],
    model[2] * lx + model[6] * ly + model[10] * lz + model[14],
    0,
  ]);
  if (![headlamp[0], headlamp[1], headlamp[2]].every(Number.isFinite)) {
    return {
      status: 1,
      minHeight,
      delta: 0,
      model: new Float32Array(16),
      headlamp: new Float32Array(4),
      groupCount,
      partialNeutral: true,
    };
  }

  return {
    status: 0,
    minHeight,
    delta,
    model,
    headlamp,
    groupCount,
    partialNeutral: false,
  };
}

const identity = () => new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function packBase(overrides = {}) {
  return packCharacterGpuSupportUniform({
    revision: 1,
    modelMatrix: identity(),
    up: { x: 0, y: 1, z: 0 },
    targetFootHeight: 0,
    vertexCount: 3,
    vertexCapacity: 3,
    headlampIndex: 2,
    grounded: 1,
    ...overrides,
  });
}

test('ABI constants and shader contract text', () => {
  assert.equal(CHARACTER_GPU_SUPPORT_UNIFORM_FLOATS, 32);
  assert.equal(CHARACTER_GPU_SUPPORT_UNIFORM_BYTES, 128);
  assert.equal(CHARACTER_GPU_SUPPORT_WORKGROUP_SIZE, 64);
  assert.equal(CHARACTER_GPU_SUPPORT_MAX_VERTICES, 131072);
  assert.equal(CHARACTER_GPU_SUPPORT_POSED_STRIDE_FLOATS, 8);
  assert.equal(CHARACTER_GPU_SUPPORT_POSED_STRIDE_BYTES, 32);
  assert.equal(CHARACTER_GPU_SUPPORT_FINAL_VEC4_COUNT, 6);
  assert.equal(CHARACTER_GPU_SUPPORT_NORMAL_OFFSET, Math.fround(0.07));
  assert.equal(characterGpuSupportGroupCount(1), 1);
  assert.equal(characterGpuSupportGroupCount(64), 1);
  assert.equal(characterGpuSupportGroupCount(65), 2);
  assert.equal(characterGpuSupportOutputVec4Count(65), 8);
  assert.equal(characterGpuSupportOutputFloatCount(65), 32);

  const wgsl = readFileSync(
    fileURLToPath(new URL('../shaders/compute/character-support.wgsl', import.meta.url)),
    'utf8',
  );
  assert.match(wgsl, /@group\(0\) @binding\(0\)/);
  assert.match(wgsl, /@group\(0\) @binding\(1\)/);
  assert.match(wgsl, /@group\(0\) @binding\(2\)/);
  assert.match(wgsl, /@group\(0\) @binding\(3\)/);
  assert.match(wgsl, /@workgroup_size\(64\)/);
  assert.match(wgsl, /fn characterSupportPartial/);
  assert.match(wgsl, /fn characterSupportFinalize/);
  assert.match(wgsl, /supportDummy/);
});

test('uniform pack owns immutable 128B snapshot with explicit revision/counts', () => {
  const model = identity();
  model[12] = 2;
  model[13] = -1;
  const a = packBase({ revision: 4, modelMatrix: model, vertexCount: 70, vertexCapacity: 128, headlampIndex: 9 });
  assert.equal(isOwnedCharacterGpuSupportUniform(a), true);
  assert.equal(a.revision, 4);
  assert.equal(a.vertexCount, 70);
  assert.equal(a.vertexCapacity, 128);
  assert.equal(a.headlampIndex, 9);
  assert.equal(a.groupCount, 2);
  assert.equal(a.grounded, 1);
  assert.equal(a.byteLength, 128);
  assert.equal(a.outputVec4Count, 8);
  assert.equal(a.posedFloatCapacity, 128 * 8);

  const params = a.params;
  const words = a.words;
  assert.equal(params[12], 2);
  assert.equal(params[19], 0);
  assert.equal(words[20], 70);
  assert.equal(words[21], 128);
  assert.equal(words[22], 9);
  assert.equal(words[23], 2);
  assert.equal(words[24], 1);
  assert.equal(params[28], CHARACTER_GPU_SUPPORT_NORMAL_OFFSET);

  model[12] = 99;
  params[12] = -7;
  assert.equal(a.params[12], 2);
  assert.equal(isOwnedCharacterGpuSupportUniform({
    revision: 4,
    params: model,
  }), false);
});

test('packer refuses bad revision, affine, unit-up, head index, grounded', () => {
  assert.throws(() => packCharacterGpuSupportUniform({
    modelMatrix: identity(),
    up: { x: 0, y: 1, z: 0 },
    targetFootHeight: 0,
    vertexCount: 1,
    vertexCapacity: 1,
    headlampIndex: 0,
    grounded: 1,
  }), /explicit revision/);

  const nonF32 = Array.from(identity());
  nonF32[0] = 1 + Number.EPSILON;
  assert.throws(() => packBase({ modelMatrix: nonF32 }), /f32-representable/);

  const projective = identity();
  projective[15] = 2;
  assert.throws(() => packBase({ modelMatrix: projective }), /affine/);

  assert.throws(() => packBase({ up: { x: 1, y: 1, z: 0 } }), /unit length/);
  assert.throws(() => packBase({ targetFootHeight: NaN }), /finite/);
  assert.throws(() => packBase({ headlampIndex: 3 }), /headlampIndex/);
  assert.throws(() => packBase({ grounded: 2 }), /grounded/);
  assert.throws(() => packBase({ vertexCapacity: 2 }), /vertexCapacity/);
  assert.throws(
    () => validateCharacterGpuSupportDispatch({ revision: 1 }, 24, 28),
    /owned support/,
  );
  const ok = packBase();
  assert.throws(
    () => validateCharacterGpuSupportDispatch(ok, 8, ok.outputFloatCount),
    /posed vertex capacity/,
  );
  assert.throws(
    () => validateCharacterGpuSupportDispatch(ok, ok.posedFloatCapacity, 4),
    /support output capacity/,
  );
  assert.equal(
    validateCharacterGpuSupportDispatch(ok, ok.posedFloatCapacity, ok.outputFloatCount),
    true,
  );
});

test('CPU expected: rotated up, nonzero translation, grounded snap', () => {
  const model = identity();
  model[0] = Math.fround(0.8);
  model[1] = Math.fround(0.6);
  model[4] = Math.fround(-0.6);
  model[5] = Math.fround(0.8);
  model[12] = Math.fround(3);
  model[13] = Math.fround(-2);
  model[14] = Math.fround(1);
  const up = { x: Math.fround(0.6), y: Math.fround(0.8), z: 0 };
  const positions = new Float32Array([
    0, 0, 0,
    1, -2, 0,
    0.5, 1, -1,
  ]);
  const normals = new Float32Array([
    0, 1, 0,
    0, 0, 1,
    1, 0, 0,
  ]);
  const packet = packBase({
    modelMatrix: model,
    up,
    targetFootHeight: Math.fround(5),
    vertexCount: 3,
    vertexCapacity: 3,
    headlampIndex: 2,
    grounded: 1,
  });
  const got = expectCharacterGpuSupportCpu(positions, normals, packet);
  assert.equal(got.status, 0);
  assert.ok(got.delta > 0);

  // Independent world-point projection oracle (matches snapModelMatrixFeetUpOnly).
  let minH = Infinity;
  for (let i = 0; i < 3; i++) {
    const o = i * 3;
    const x = model[0] * positions[o] + model[4] * positions[o + 1] + model[8] * positions[o + 2] + model[12];
    const y = model[1] * positions[o] + model[5] * positions[o + 1] + model[9] * positions[o + 2] + model[13];
    const z = model[2] * positions[o] + model[6] * positions[o + 1] + model[10] * positions[o + 2] + model[14];
    minH = Math.min(minH, x * up.x + y * up.y + z * up.z);
  }
  assert.ok(Math.abs(got.minHeight - minH) < 1e-6);
  const expectDelta = Math.max(Math.fround(5) - minH, 0);
  assert.ok(Math.abs(got.delta - expectDelta) < 1e-6);
  assert.ok(Math.abs(got.model[12] - (model[12] + up.x * expectDelta)) < 1e-6);
  assert.ok(Math.abs(got.model[13] - (model[13] + up.y * expectDelta)) < 1e-6);
  assert.ok(Math.abs(got.model[14] - (model[14] + up.z * expectDelta)) < 1e-6);

  const lx = positions[6] + normals[6] * CHARACTER_GPU_SUPPORT_NORMAL_OFFSET;
  const ly = positions[7] + normals[7] * CHARACTER_GPU_SUPPORT_NORMAL_OFFSET;
  const lz = positions[8] + normals[8] * CHARACTER_GPU_SUPPORT_NORMAL_OFFSET;
  const hx = got.model[0] * lx + got.model[4] * ly + got.model[8] * lz + got.model[12];
  const hy = got.model[1] * lx + got.model[5] * ly + got.model[9] * lz + got.model[13];
  const hz = got.model[2] * lx + got.model[6] * ly + got.model[10] * lz + got.model[14];
  assert.ok(Math.abs(got.headlamp[0] - hx) < 1e-6);
  assert.ok(Math.abs(got.headlamp[1] - hy) < 1e-6);
  assert.ok(Math.abs(got.headlamp[2] - hz) < 1e-6);
  assert.equal(got.headlamp[3], 0);
});

test('CPU expected: airborne and no-downward-snap leave translation unchanged', () => {
  const model = identity();
  model[13] = Math.fround(4);
  const positions = new Float32Array([0, 1, 0, 0, 2, 0]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0]);

  const airborne = packBase({
    modelMatrix: model,
    targetFootHeight: 0,
    vertexCount: 2,
    vertexCapacity: 2,
    headlampIndex: 0,
    grounded: 0,
  });
  const air = expectCharacterGpuSupportCpu(positions, normals, airborne);
  assert.equal(air.status, 0);
  assert.equal(air.delta, 0);
  assert.equal(air.model[13], 4);

  const noSnap = packBase({
    modelMatrix: model,
    targetFootHeight: Math.fround(-10),
    vertexCount: 2,
    vertexCapacity: 2,
    headlampIndex: 1,
    grounded: 1,
  });
  const groundedHigh = expectCharacterGpuSupportCpu(positions, normals, noSnap);
  assert.equal(groundedHigh.status, 0);
  assert.equal(groundedHigh.delta, 0);
  assert.equal(groundedHigh.model[13], 4);
  assert.equal(groundedHigh.minHeight, 5);
});

test('CPU expected: non-finite posed data fails closed with zero model/lamp', () => {
  const positions = new Float32Array([0, 0, 0, NaN, 1, 0, 0, 2, 0]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const packet = packBase({ vertexCount: 3, vertexCapacity: 4, headlampIndex: 0 });
  const got = expectCharacterGpuSupportCpu(positions, normals, packet);
  assert.equal(got.status, 1);
  assert.deepEqual(Array.from(got.model), Array(16).fill(0));
  assert.deepEqual(Array.from(got.headlamp), [0, 0, 0, 0]);
  assert.equal(got.delta, 0);
  assert.equal(got.partialNeutral, true);
});

test('tail capacity: output size covers partials+final only; suffix host-owned', () => {
  const packet = packBase({ vertexCount: 100, vertexCapacity: 128, headlampIndex: 0 });
  assert.equal(packet.groupCount, 2);
  assert.equal(packet.outputVec4Count, 8);
  assert.equal(packet.outputFloatCount, 32);
  // Host may allocate a longer buffer; packer reports the live prefix length only.
  assert.equal(
    validateCharacterGpuSupportDispatch(packet, 128 * 8, packet.outputFloatCount + 16),
    true,
  );
  const positions = new Float32Array(100 * 3);
  const normals = new Float32Array(100 * 3);
  for (let i = 0; i < 100; i++) {
    positions[i * 3 + 1] = Math.fround(i * 0.01);
    normals[i * 3 + 1] = 1;
  }
  const got = expectCharacterGpuSupportCpu(positions, normals, packet);
  assert.equal(got.status, 0);
  assert.equal(got.groupCount, 2);
  assert.equal(got.minHeight, 0);
});
