import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLiquidRigidReactionGpu,
  packRigidReactionParameters,
} from '../rhi/liquid-rigid-reaction-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const source = 'rigid reaction kernel';
const external = (size, usage = USAGE.STORAGE) => ({ size, usage });
const snapshot = (extra = {}) => ({
  buffer: extra.buffer ?? { size: 16, usage: USAGE.STORAGE | USAGE.COPY_SRC },
  countF: extra.countF ?? 2,
  boundaryCapacity: extra.boundaryCapacity ?? 3,
});

function mock() {
  const buffers = [], modules = [], passes = [], copies = [], ops = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; },
    async popErrorScope() { depth--; return null; },
    createBindGroupLayout(d) { return d; },
    createPipelineLayout(d) { return d; },
    createShaderModule(d) { modules.push(d); return d; },
    async createComputePipelineAsync(d) { return d.compute.entryPoint; },
    createBuffer(d) {
      const memory = new ArrayBuffer(d.size);
      const b = { ...d, memory, destroyed: false, getMappedRange: () => memory,
        unmap() { this.mappedAtCreation = false; }, destroy() { this.destroyed = true; } };
      buffers.push(b); return b;
    },
    createBindGroup(d) { return d; },
  };
  const encoder = {
    copyBufferToBuffer(...args) { copies.push(args); ops.push(['copy']); },
    beginComputePass(d) {
      const record = { name: d.label }; passes.push(record); ops.push(['pass', d.label]);
      return { setPipeline(p) { record.pipeline = p; }, setBindGroup() {},
        dispatchWorkgroups(n) { record.n = n; }, end() {} };
    },
  };
  return { device, encoder, buffers, modules, passes, copies, ops, depth: () => depth };
}

const inputs = (capacity = 4, countF = 2, countB = 3, bodyCount = 2) => ({
  countF, countB, bodyCount, dt: 1 / 120,
  positions: external(capacity * 16), forces: external((countF + countB) * 16),
  vessel: external(48), energyStatus: external(16), frameStatus: external(16),
});

test('factory rejects non-boolean dynamicCounts; static accumulate stays UNIFORM-only', async () => {
  await assert.rejects(createLiquidRigidReactionGpu(mock().device, source, {
    capacity: 4, dynamicCounts: 'true',
  }), /dynamicCounts/);
  const m = mock(), gpu = await createLiquidRigidReactionGpu(m.device, source, { capacity: 4 });
  assert.equal(m.modules[0].code, source);
  gpu.beginFrame(m.encoder);
  const acc = gpu.encodeAccumulate(m.encoder, inputs());
  assert.equal(acc.uniforms[0].usage, USAGE.UNIFORM);
  assert.deepEqual([...new Uint32Array(acc.uniforms[0].memory)],
    [...packRigidReactionParameters(2, 2, 3, 4, 1 / 120, 0)]);
  assert.equal(m.copies.length, 0);
  assert.deepEqual(m.passes.map(p => p.name), ['clearRigidReaction', 'reduceRigidReactionPartials', 'accumulateRigidReaction']);
  assert.deepEqual(m.passes.map(p => p.n), [1, 1, 1]);
  const n = m.buffers.length;
  assert.throws(() => gpu.encodeAccumulate(m.encoder, { ...inputs(), countSnapshot: snapshot() }), /dynamicCounts/);
  assert.equal(m.buffers.length, n);
  gpu.destroy();
});

test('dynamic accumulate copies actualB to reaction32 offset8 before compute; dispatch stays bodyCount', async () => {
  const m = mock();
  const gpu = await createLiquidRigidReactionGpu(m.device, source, { capacity: 65, dynamicCounts: true });
  assert.equal(m.modules[0].code, source);
  gpu.beginFrame(m.encoder);
  const countSnapshot = snapshot({ countF: 4, boundaryCapacity: 65 });
  const acc = gpu.encodeAccumulate(m.encoder, { ...inputs(65, 4, 65, 65), countSnapshot });
  assert.equal(acc.uniforms[0].usage, USAGE.UNIFORM | USAGE.COPY_DST);
  const packed = new Uint32Array(acc.uniforms[0].memory);
  assert.equal(packed[1], 65);
  assert.equal(packed[2], 65);
  assert.deepEqual(m.copies, [[countSnapshot.buffer, 4, acc.uniforms[0], 8, 4]]);
  assert.deepEqual(m.ops.slice(1, 4), [
    ['copy'], ['pass', 'reduceRigidReactionPartials'], ['pass', 'accumulateRigidReaction'],
  ]);
  assert.equal(m.passes[1].n, 2);
  gpu.destroy();
});

test('snapshot mode/count/alias reject before allocation; frame ops never copy', async () => {
  const m = mock();
  const gpu = await createLiquidRigidReactionGpu(m.device, source, { capacity: 4, dynamicCounts: true });
  const frame = inputs().frameStatus;
  const before = m.buffers.length;
  assert.throws(() => gpu.beginFrame(m.encoder, { countSnapshot: snapshot() }), /encodeAccumulate/);
  assert.throws(() => gpu.encodeValidate(m.encoder, { frameStatus: frame, countSnapshot: snapshot() }), /encodeAccumulate/);
  assert.throws(() => gpu.encodePublish(m.encoder, {
    frameStatus: frame, frameId: 1, countSnapshot: snapshot(),
  }), /encodeAccumulate/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, inputs()), /countSnapshot/);
  const a = inputs();
  assert.throws(() => gpu.encodeAccumulate({ beginComputePass() { return {}; } }, {
    ...a, countSnapshot: snapshot(),
  }), /encoder/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ countF: 1 }),
  }), /counts/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ boundaryCapacity: 2 }),
  }), /counts/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: { size: 15, usage: USAGE.STORAGE | USAGE.COPY_SRC } }),
  }), /snapshot/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: { size: 16, usage: USAGE.COPY_SRC } }),
  }), /snapshot/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: a.forces }),
  }), /snapshot/);
  assert.throws(() => gpu.encodeAccumulate(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: gpu.feedback }),
  }), /snapshot/);
  assert.equal(m.buffers.length, before);
  assert.equal(m.passes.length, 0);
  assert.equal(m.copies.length, 0);
  gpu.beginFrame(m.encoder);
  gpu.encodeAccumulate(m.encoder, { ...inputs(), countSnapshot: snapshot() });
  gpu.encodeValidate(m.encoder, { frameStatus: frame });
  gpu.encodePublish(m.encoder, { frameStatus: frame, frameId: 3 });
  assert.equal(m.copies.length, 1);
  assert.deepEqual(m.passes.map(p => p.name), [
    'clearRigidReaction', 'reduceRigidReactionPartials', 'accumulateRigidReaction',
    'validateRigidReaction', 'publishRigidReaction',
  ]);
  gpu.destroy();
});
