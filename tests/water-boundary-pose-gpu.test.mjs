import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLiquidBoundaryPoseGpu,
  packBoundaryPoseParameters,
} from '../rhi/liquid-boundary-pose-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const sources = () => ({ contact: 'contact helper', pose: 'pose kernel' });
const external = (size, usage = USAGE.STORAGE) => ({ size, usage });
const snapshot = (extra = {}) => ({
  buffer: extra.buffer ?? { size: 16, usage: USAGE.STORAGE | USAGE.COPY_SRC },
  countF: extra.countF ?? 99,
  boundaryCapacity: extra.boundaryCapacity ?? 3,
});

function mock(failure) {
  const buffers = [], modules = [], passes = [], copies = [], ops = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; },
    async popErrorScope() { depth--; return failure === 'scope' ? { message: 'scope failed' } : null; },
    createBindGroupLayout(d) { return d; },
    createPipelineLayout(d) { return d; },
    createShaderModule(d) { modules.push(d); return d; },
    async createComputePipelineAsync(d) { return d.compute.entryPoint; },
    createBuffer(d) {
      if (failure === 'allocation') throw Error('allocation failed');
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

const inputs = (capacity = 4, count = 3, bodyCount = 2) => ({
  count, bodyCount,
  positions: external(capacity * 16), vessel: external(48), frameStatus: external(16),
});

test('factory rejects non-boolean dynamicCounts; static encode keeps UNIFORM-only pose16 and source', async () => {
  await assert.rejects(createLiquidBoundaryPoseGpu(mock().device, sources(), {
    capacity: 4, dynamicCounts: 1,
  }), /dynamicCounts/);
  const m = mock(), gpu = await createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 4 });
  assert.equal(m.modules[0].code, 'contact helper\npose kernel');
  const out = gpu.encode(m.encoder, inputs());
  assert.equal(out.uniforms[0].usage, USAGE.UNIFORM);
  assert.deepEqual([...new Uint32Array(out.uniforms[0].memory)], [...packBoundaryPoseParameters(3, 2, 4)]);
  assert.equal(m.copies.length, 0);
  assert.equal(m.passes[0].n, 1);
  const n = m.buffers.length;
  assert.throws(() => gpu.encode(m.encoder, { ...inputs(), countSnapshot: snapshot() }), /dynamicCounts/);
  assert.equal(m.buffers.length, n);
  assert.equal(m.passes.length, 1);
  gpu.destroy();
});

test('dynamic pose copies snapshot actualB into uniform word0 before compute', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 4, dynamicCounts: true });
  assert.equal(m.modules[0].code, 'contact helper\npose kernel');
  const countSnapshot = snapshot();
  const out = gpu.encode(m.encoder, { ...inputs(), countSnapshot });
  assert.equal(out.uniforms[0].usage, USAGE.UNIFORM | USAGE.COPY_DST);
  assert.deepEqual([...new Uint32Array(out.uniforms[0].memory)], [...packBoundaryPoseParameters(3, 2, 4)]);
  assert.deepEqual(m.copies, [[countSnapshot.buffer, 4, out.uniforms[0], 0, 4]]);
  assert.deepEqual(m.ops, [['copy'], ['pass', 'poseBoundarySamples']]);
  assert.equal(m.passes[0].n, 1);
  gpu.destroy();
});

test('pose snapshot mode/count/alias reject before allocation and commands', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 4, dynamicCounts: true });
  const before = m.buffers.length;
  const a = inputs();
  assert.throws(() => gpu.encode(m.encoder, a), /countSnapshot/);
  assert.throws(() => gpu.encode({ beginComputePass() { return {}; } }, {
    ...inputs(), countSnapshot: snapshot(),
  }), /encoder/);
  assert.throws(() => gpu.encode(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ boundaryCapacity: 2 }),
  }), /capacity/);
  assert.throws(() => gpu.encode(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: { size: 32, usage: USAGE.STORAGE | USAGE.COPY_SRC } }),
  }), /snapshot/);
  assert.throws(() => gpu.encode(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: { size: 16, usage: USAGE.STORAGE } }),
  }), /snapshot/);
  assert.throws(() => gpu.encode(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: a.positions }),
  }), /snapshot/);
  assert.throws(() => gpu.encode(m.encoder, {
    ...inputs(), countSnapshot: snapshot({ buffer: gpu.positions }),
  }), /snapshot/);
  assert.equal(m.buffers.length, before);
  assert.equal(m.passes.length, 0);
  assert.equal(m.copies.length, 0);
  gpu.encode(m.encoder, { ...inputs(), countSnapshot: snapshot({ countF: 7 }) });
  assert.equal(m.copies.length, 1);
  gpu.destroy();
});
