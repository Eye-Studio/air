import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';
import { createCharacterOpticalPoseHistory } from '../engine/character/optical-pose-history.mjs';
import { createWebGPUOpticalCharacterInputs } from '../rhi/webgpu-optical-character-inputs.mjs';

test('ordinary buffers remain valid without a SharedArrayBuffer global, while actual shared buffers still reject', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'SharedArrayBuffer'), Shared = globalThis.SharedArrayBuffer;
  const usage = globalThis.GPUBufferUsage; globalThis.GPUBufferUsage = { STORAGE: 1, UNIFORM: 2, COPY_DST: 4 };
  let owner, history;
  try {
    delete globalThis.SharedArrayBuffer;
    const indices = new Uint32Array([0, 1, 2]), positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const packet = createCharacterPreviousGeometry({ indices, vertexCount: 3 }); packet.update({ positions, poseGeneration: 0 });
    history = createCharacterOpticalPoseHistory({ indices, vertexCount: 3 }); history.prepare({ enabled: true });
    const modelMatrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const ticket = history.snapshot({ positions, modelMatrix, renderOrigin: { x: 0, y: 0, z: 0 }, generation: 1 });
    let writes = 0;
    owner = createWebGPUOpticalCharacterInputs({ device: {
      createBuffer(d) { return { ...d, destroy() {} }; },
      queue: { writeBuffer() { writes++; }, onSubmittedWorkDone: () => Promise.resolve() } } });
    await owner.prepare({ enabled: true });
    const staged = owner.stage({ encoder: {}, pose: ticket }); assert.equal(writes, 2); staged.discard(); ticket.discard();
    if (Shared) {
      const sharedIndices = new Uint32Array(new Shared(12)); sharedIndices.set(indices);
      assert.throws(() => createCharacterPreviousGeometry({ indices: sharedIndices, vertexCount: 3 }), /nonshared/);
      assert.throws(() => createCharacterOpticalPoseHistory({ indices: sharedIndices, vertexCount: 3 }), /Nonshared/);
      const data = new Uint32Array(new Shared(packet.data.byteLength)); data.set(packet.data);
      const bad = { generation: 1, previousGeneration: 0, previousValid: false, previousGeometry: { ...packet, data } };
      assert.throws(() => owner.stage({ encoder: {}, pose: bad }), /Owned geometry/); assert.equal(writes, 2);
    }
    await owner.dispose(); history.dispose();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'SharedArrayBuffer', descriptor); else delete globalThis.SharedArrayBuffer;
    globalThis.GPUBufferUsage = usage;
    if (owner) await owner.dispose(); history?.dispose();
  }
});
