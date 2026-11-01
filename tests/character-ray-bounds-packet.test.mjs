import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createCharacterRayBoundsPacker } from '../rhi/character-ray-bounds.mjs';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const context = vm.createContext({ window: {}, Float32Array });
vm.runInContext(source('../shaders/webgpu/ray-character.js'), context);
vm.runInContext(source('../engine/character/ray-lod.js'), context);
const { characterRayBoundsLayout: layout, createRayCharacterWGSL } = context.window.EngineShaderChunks.webgpuRay;
const pack = createCharacterRayBoundsPacker(layout);
const word = record => record * layout.stride + layout.padding;

function packet(count = 12) {
  const data = new Float32Array(count * layout.stride);
  for (let t = 0; t < count; t++) {
    for (let p = 0; p < 9; p++) data[t * 16 + p] = Math.sin(t * 9 + p) * (p + 1) + t / 8;
    for (let p = 9; p < 15; p++) data[t * 16 + p] = (p - 11) / 7;
    data[word(t)] = 0.38;
  }
  return data;
}

function assertExactBounds(data, count) {
  assert.equal(data[word(6)], layout.marker);
  assert.equal(data[word(7)], count);
  for (let a = 0; a < 3; a++) {
    const values = [];
    for (let t = 0; t < count; t++) for (let c = 0; c < 3; c++) values.push(data[t * 16 + c * 3 + a]);
    assert.equal(data[word(a)], Math.min(...values));
    assert.equal(data[word(a + 3)], Math.max(...values));
  }
}

function assertOnlyMetadataChanged(before, after, allowed = [0, 1, 2, 3, 4, 5, 6, 7]) {
  const slots = new Set(allowed.map(word));
  for (let i = 0; i < before.length; i++) if (!slots.has(i)) assert.ok(Object.is(after[i], before[i]), `unexpected write at float ${i}`);
}

test('canonical shader layout gates absent or mismatched metadata back to brute force', () => {
  assert.ok(Object.isFrozen(layout));
  const wgsl = createRayCharacterWGSL();
  const gate = wgsl.slice(wgsl.indexOf('fn characterRayBoundsMayHit'), wgsl.indexOf('fn traceCharacter'));
  assert.ok(gate.includes(`characterTris[${word(6)}] != ${layout.marker}.0`));
  assert.ok(gate.includes(`characterTris[${word(7)}] != f32(count)`));
  assert.match(gate, /\{ return true; \}/);
});

test('exact extrema use only the active packed subset; only first eight pads change', () => {
  const data = packet(13);
  data.fill(1e20, 12 * 16); // Inactive capacity must not enlarge the subset bounds.
  const before = data.slice();
  assert.equal(pack(data, 12), true);
  assertExactBounds(data, 12);
  assertOnlyMetadataChanged(before, data);
});

test('f32 subarray offsets, signed zero and degenerate bounds preserve xyz/UV bits', () => {
  const storage = new Float32Array(16 * 10).fill(42);
  const data = storage.subarray(16, 16 * 9);
  data.fill(0);
  data[0] = -0;
  data[9] = -0;
  const before = data.slice();
  assert.equal(pack(data, 8), true);
  assertExactBounds(data, 8);
  assertOnlyMetadataChanged(before, data);
  assert.ok(storage.subarray(0, 16).every(v => v === 42));
  assert.ok(storage.subarray(16 * 9).every(v => v === 42));
});

for (const count of [undefined, NaN, Infinity, -1, 0, 7, 8.5, 13, Number.MAX_SAFE_INTEGER]) {
  test(`invalid count ${String(count)} clears a previously valid marker`, () => {
    const data = packet();
    assert.equal(pack(data, 12), true);
    const before = data.slice();
    assert.equal(pack(data, count), false);
    assert.equal(data[word(6)], 0);
    assertOnlyMetadataChanged(before, data, [6]);
  });
}

test('short packets fail closed without writing outside available storage', () => {
  for (const length of [0, 15, word(6), word(6) + 1, 8 * 16 - 1]) {
    const data = new Float32Array(length).fill(layout.marker);
    assert.equal(pack(data, 8), false);
    if (length > word(6)) assert.equal(data[word(6)], 0);
    for (let i = 0; i < length; i++) if (i !== word(6)) assert.equal(data[i], layout.marker);
  }
});

test('nonfinite positions anywhere in active triangles clear the marker without partial publication', () => {
  for (const bad of [NaN, Infinity, -Infinity]) for (const offset of [0, 7 * 16 + 5, 11 * 16 + 8]) {
    const data = packet();
    pack(data, 12);
    data[offset] = bad;
    const before = data.slice();
    assert.equal(pack(data, 12), false);
    assert.equal(data[word(6)], 0);
    assertOnlyMetadataChanged(before, data, [6]);
  }
});

test('legacy roughness/nonzero pads do not masquerade as published metadata', () => {
  for (const legacy of [0, 0.38, 0.72, 1, -1]) {
    const data = packet();
    for (let t = 0; t < 12; t++) data[word(t)] = legacy;
    assert.notEqual(data[word(6)], layout.marker);
    assert.equal(pack(data, 7), false);
    assert.equal(data[word(6)], 0);
    assert.equal(pack(data, 12), true);
    assertExactBounds(data, 12);
  }
});

test('same mutable pose storage is rescanned and a failed pose can recover', () => {
  const data = packet();
  pack(data, 12);
  const oldMax = data[word(3)];
  data[11 * 16] = 1234.25;
  assert.equal(pack(data, 12), true);
  assertExactBounds(data, 12);
  assert.ok(data[word(3)] > oldMax);
  data[0] = NaN;
  assert.equal(pack(data, 12), false);
  data[0] = -4321.5;
  assert.equal(pack(data, 12), true);
  assertExactBounds(data, 12);
});

test('exact subset bounds remain valid for the rejected full-BVH cancellation counterexample', () => {
  const positions = new Float32Array([-(2 ** 54), 1, 0, -(2 ** 54), 1, 0, -(2 ** 54), 1, 0]);
  const indices = new Uint32Array(8 * 3);
  for (let t = 0; t < 8; t++) indices.set([0, 1, 2], t * 3);
  const uvs = new Float32Array(6);
  const modelMatrix = new Float32Array([1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 2 ** 54, 0, 0, 1]);
  const bvh = createCharacterShadowBvh(positions, indices).refit(positions, uvs, modelMatrix);
  const ray = context.window.EngineCharacterRayLod.build({ positions, indices, uvs, modelMatrix, screenPx: 100 });
  assert.equal(ray.data[0], 0);
  assert.equal(bvh.data[bvh.triangleOffset], 1);
  assert.ok(ray.data[0] < bvh.data[0]);
  assert.equal(pack(ray.data, ray.triCount), true);
  assertExactBounds(ray.data, ray.triCount);
  assert.equal(ray.data[word(0)], 0);
});

test('production setScene packs private fresh copies and leaves producer storage untouched', () => {
  const writes = [];
  const device = { createBuffer: desc => ({ ...desc, destroy() {} }),
    queue: { writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, data: data.slice() }); } } };
  const terrain = { CAPACITY_BYTES: 16, pack: () => new Float32Array(4), packDisabled: () => new Float32Array(4),
    createUploadState: () => ({ update() {} }) };
  const window = { EngineCharacterRayLod: { MAX_TRIS: 16, FLOATS_PER_TRI: 16 },
    EngineCharacterRayBounds: { pack }, EngineTerrainGpuPacket: terrain,
    EngineWaterGpuPacket: { CAPACITY_BYTES: 16, packDisabled: () => new Float32Array(4), pack: () => new Float32Array(4) } };
  const host = vm.createContext({ window, Float32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } });
  vm.runInContext(source('../rhi/webgpu-scene-buffers.js'), host);
  const buffers = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, { maxSpheres: 1 });
  const data = packet(), before = data.slice();
  const scene = { sphereCount: 0, characterTris: { data, triCount: 12 } };
  const upload = () => {
    buffers.setScene({}, scene);
    return writes.filter(w => w.buffer === buffers.characterBuffer).at(-1).data;
  };
  assertExactBounds(upload(), 12);
  assert.deepEqual(data, before);
  data[0] = -999;
  assertExactBounds(upload(), 12);
  assert.equal(data[word(6)], before[word(6)]);
  scene.characterTris.triCount = 7;
  assert.equal(upload()[word(6)], 0, 'previous frame marker cannot leak into a short frame');
  buffers.dispose();
});
