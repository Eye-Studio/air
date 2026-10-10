import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sourceUrl = new URL('../rhi/webgpu-scene-buffers.js', import.meta.url);
const shadowCapacity = 16 * 1024 * 1024 / Float32Array.BYTES_PER_ELEMENT;

function makeHarness() {
  const writes = [];
  const buffers = [];
  const terrainPacket = new Float32Array([0, 11, 12, 13]);
  const waterPacket = new Float32Array([0, 21, 22, 23]);
  const window = {
    EngineTerrainGpuPacket: {
      CAPACITY_BYTES: terrainPacket.byteLength,
      pack: () => terrainPacket,
      packDisabled: () => terrainPacket,
      createUploadState: () => ({
        update(patch, origin, revision, upload) {
          assert.equal(patch, null);
          assert.deepEqual(origin, [0, 0, 0]);
          assert.equal(revision, 0);
          upload(terrainPacket);
        },
        stats: () => ({}),
      }),
    },
    EngineWaterGpuPacket: {
      CAPACITY_BYTES: waterPacket.byteLength,
      packDisabled: () => waterPacket,
      pack(bodies, origin) {
        assert.deepEqual(Array.from(bodies), []);
        assert.deepEqual(origin, [0, 0, 0]);
        return waterPacket;
      },
    },
  };
  const device = {
    createBuffer(descriptor) {
      const buffer = { ...descriptor, destroy() {} };
      buffers.push(buffer);
      return buffer;
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        assert.ok(buffers.includes(buffer));
        assert.ok(ArrayBuffer.isView(data));
        assert.equal(offset % 4, 0);
        assert.ok(offset >= 0 && offset + data.byteLength <= buffer.size);
        // Copy now: the production staging arrays are reused on the next frame.
        writes.push({ buffer, offset, data: new Float32Array(data), bytes: data.byteLength });
      },
    },
  };
  const context = vm.createContext({
    window, Float32Array, GPUBufferUsage: { STORAGE: 128, COPY_DST: 8 },
  });
  vm.runInContext(readFileSync(new URL('../engine/character/ray-lod.js', import.meta.url), 'utf8'),
    context, { filename: 'engine/character/ray-lod.js' });
  vm.runInContext(readFileSync(sourceUrl, 'utf8'), context,
    { filename: sourceUrl.pathname });
  const sceneBuffers = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, maxBoxes: 1, maxLineLights: 1 });
  const lod = window.EngineCharacterRayLod;
  const triCapacity = lod.MAX_TRIS * lod.FLOATS_PER_TRI;
  const shadowBase = triCapacity + 24 * 8;
  assert.equal(writes.length, 2, 'constructor initializes terrain and water only');
  writes.length = 0;
  return { sceneBuffers, writes, triCapacity, shadowBase, lod };
}

function planFor(triCount) {
  const nodeCount = triCount * 2 - 1;
  return Object.freeze({ triCount, nodeCount, triangleOffset: nodeCount * 8 });
}

test('full surface opt-in uses the existing CPU/GPU BVH and rejects ambiguous producers before uploads', () => {
  const { sceneBuffers: api, writes, shadowBase } = makeHarness();
  const scene = { sphereCount: 0, renderOrigin: [0, 0, 0], characterRayFullBvh: true };
  const frame = {}, plan = planFor(2);
  api.setScene(frame, scene, plan);
  assert.equal(frame.characterTriCount, -1);
  assert.equal(frame.characterCapsuleCount, -plan.nodeCount);
  assert.equal(frame.characterCapsuleOffset, shadowBase + plan.triangleOffset);
  const upload = writes.filter(w => w.buffer === api.characterBuffer);
  assert.equal(upload.length, 0, 'GPU full BVH needs no CPU prefix upload');
  const cpuPacket = { ...plan, data: new Float32Array(plan.triangleOffset + plan.triCount * 16) };
  writes.length = 0;
  api.setScene(frame, { ...scene, characterShadowBvh: cpuPacket });
  assert.equal(frame.characterTriCount, -1);
  const cpuUploads = writes.filter(w => w.buffer === api.characterBuffer);
  assert.equal(cpuUploads.length, 1, 'CPU full BVH uploads only its packet');
  assert.equal(cpuUploads[0].offset, shadowBase * 4);
  for (const invalid of [
    { scene, plan: null },
    { scene: { ...scene, characterRayFullBvh: 1 }, plan },
    { scene: { ...scene, characterTris: { triCount: 0 } }, plan },
    { scene: { ...scene, characterShadowBvh: cpuPacket }, plan },
    { scene, plan: { ...plan, triangleOffset: 1 } },
  ]) {
    writes.length = 0;
    assert.throws(() => api.setScene(frame, invalid.scene, invalid.plan));
    assert.equal(writes.length, 0);
  }
  api.setScene(frame, { sphereCount: 0, renderOrigin: [0, 0, 0], characterRayFullBvh: false });
  assert.equal(frame.characterTriCount, 0);
  assert.equal(frame.characterCapsuleCount, 0);
  assert.ok(writes.some(w => w.buffer === api.characterBuffer && w.offset === 0),
    'returning to legacy restores prefix upload');
});

test('classic scene buffers preserve CPU packing and publish bounded GPU shadow packets without BVH uploads', () => {
  const { sceneBuffers: api, writes, triCapacity, shadowBase, lod } = makeHarness();
  const scene = {
    sphereCount: 0,
    renderOrigin: [0, 0, 0],
    characterTris: { triCount: 1, data: new Float32Array(16).fill(3) },
    characterShadowCapsules: { count: 1, data: new Float32Array(8).fill(7) },
  };
  const frame = {};
  const output = api.getCharacterShadowRefitOutput();
  assert.equal(output.outputBuffer, api.characterBuffer);
  assert.equal(output.outputBaseFloats, shadowBase);
  assert.equal(output.outputFloatCapacity, shadowBase + shadowCapacity);
  assert.equal(api.characterBuffer.size, output.outputFloatCapacity * 4);
  const characterWrites = () => writes.filter(write => write.buffer === api.characterBuffer);

  // Full-detail (~12 MiB), maximum fitting BVH, then smaller successive poses.
  const maxTris = Math.floor((shadowCapacity + 8) / 32);
  const plans = [planFor(98304), planFor(maxTris), planFor(2), planFor(98304)];
  for (const plan of plans) {
    writes.length = 0;
    api.setScene(frame, scene, plan);
    assert.equal(frame.characterTriCount, 1);
    assert.equal(frame.characterCapsuleCount, -plan.nodeCount);
    assert.equal(frame.characterCapsuleOffset, shadowBase + plan.triangleOffset);
    assert.ok(frame.characterCapsuleOffset + plan.triCount * 16 <= output.outputFloatCapacity);
    assert.equal(writes.length, 6, 'ordinary scene/terrain/water uploads remain');
    const uploads = characterWrites();
    assert.equal(uploads.length, 1, 'GPU packet must not upload a CPU BVH');
    assert.equal(uploads[0].offset, 0);
    assert.equal(uploads[0].bytes, shadowBase * 4);
    assert.deepEqual(uploads[0].data.subarray(0, 16), scene.characterTris.data);
    assert.ok(uploads[0].data.subarray(triCapacity).every(value => value === 0),
      'negative BVH count must not pack legacy capsules');
    assert.ok(uploads.every(write => write.offset + write.bytes <= shadowBase * 4),
      'CPU writes must leave the entire GPU refit output region untouched');
    const currentOutput = api.getCharacterShadowRefitOutput();
    assert.equal(currentOutput.outputBuffer, output.outputBuffer);
    assert.equal(currentOutput.outputBaseFloats, output.outputBaseFloats);
    assert.equal(currentOutput.outputFloatCapacity, output.outputFloatCapacity);
  }
  assert.equal(shadowCapacity - (plans[1].triangleOffset + plans[1].triCount * 16), 8,
    'maximum fitting topology leaves only eight floats unused');

  const cpuPlan = planFor(98304);
  const cpuPacket = {
    ...cpuPlan,
    data: new Float32Array(cpuPlan.triangleOffset + cpuPlan.triCount * 16).fill(5),
  };
  writes.length = 0;
  assert.throws(() => api.setScene(frame, { ...scene, characterShadowBvh: cpuPacket }, cpuPlan),
    /mutually exclusive/);
  assert.equal(writes.length, 0, 'conflicting producers throw before any queue write');

  const oversized = planFor(maxTris + 1);
  writes.length = 0;
  assert.throws(() => api.setScene(frame, scene, oversized), /GPU.*exceeds capacity/);
  assert.equal(writes.length, 0, 'unsupported GPU size throws before any queue write');
  for (const bad of [planFor(0), planFor(NaN), planFor(1.5),
    { ...cpuPlan, nodeCount: 0 }, { ...cpuPlan, triangleOffset: 7 }]) {
    assert.throws(() => api.setScene(frame, scene, bad), /GPU.*exceeds capacity/);
    assert.equal(writes.length, 0, 'malformed GPU topology fails before uploads');
  }

  // The legacy full CPU BVH still uploads at the byte-addressed shadow base.
  api.setScene(frame, { ...scene, characterShadowBvh: cpuPacket });
  assert.equal(frame.characterCapsuleCount, -cpuPacket.nodeCount);
  assert.equal(frame.characterCapsuleOffset, shadowBase + cpuPacket.triangleOffset);
  assert.equal(writes.length, 7);
  const cpuUploads = characterWrites();
  assert.equal(cpuUploads.length, 2);
  assert.equal(cpuUploads[0].bytes, shadowBase * 4);
  assert.equal(cpuUploads[1].offset, shadowBase * 4);
  assert.equal(cpuUploads[1].bytes, cpuPacket.data.byteLength);
  assert.deepEqual(cpuUploads[1].data, cpuPacket.data);

  writes.length = 0;
  const oversizedCpu = {
    ...oversized,
    data: new Float32Array(oversized.triangleOffset + oversized.triCount * 16),
  };
  assert.throws(() => api.setScene(frame, { ...scene, characterShadowBvh: oversizedCpu }),
    /Invalid or oversized/);
  assert.equal(writes.length, 0, 'unsupported CPU size throws before any queue write');

  // Switching out of BVH mode restores legacy capsules and bounded ray LOD.
  const legacy = {
    ...scene,
    characterTris: {
      triCount: lod.MAX_TRIS + 1,
      data: new Float32Array(triCapacity + lod.FLOATS_PER_TRI).fill(9),
    },
  };
  api.setScene(frame, legacy, null);
  assert.equal(frame.characterTriCount, lod.MAX_TRIS);
  assert.equal(frame.characterCapsuleCount, 1);
  assert.equal(frame.characterCapsuleOffset, triCapacity);
  assert.equal(characterWrites().length, 1);
  assert.ok(characterWrites()[0].data.subarray(0, triCapacity).every(value => value === 9));
  assert.deepEqual(characterWrites()[0].data.subarray(triCapacity, triCapacity + 8),
    scene.characterShadowCapsules.data);
  assert.ok(characterWrites()[0].data.subarray(triCapacity + 8).every(value => value === 0));
});
