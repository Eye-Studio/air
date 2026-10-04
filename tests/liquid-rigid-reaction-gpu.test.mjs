import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createLiquidRigidReactionGpu,
  packRigidReactionParameters,
  LiquidRigidReactionGpuAbi,
} from '../rhi/liquid-rigid-reaction-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const source = readFileSync(new URL('../shaders/compute/liquid-rigid-reaction.wgsl', import.meta.url), 'utf8');
const external = (size, usage = USAGE.STORAGE) => ({ size, usage });

function mock(failure) {
  const buffers = [], layouts = [], groups = [], passes = [], modules = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; },
    async popErrorScope() { depth--; return failure === 'scope' ? { message: 'scope failed' } : null; },
    createBindGroupLayout(d) { layouts.push(d); return d; },
    createPipelineLayout(d) { return d; },
    createShaderModule(d) { modules.push(d); return d; },
    async createComputePipelineAsync(d) {
      if (failure === 'pipeline') throw Error('pipeline failed');
      return d.compute.entryPoint;
    },
    createBuffer(d) {
      if (failure === 'allocation') throw Error('allocation failed');
      const memory = new ArrayBuffer(d.size);
      const b = { ...d, memory, destroyed: false, getMappedRange: () => memory,
        unmap() { this.mappedAtCreation = false; }, destroy() { this.destroyed = true; } };
      buffers.push(b); return b;
    },
    createBindGroup(d) {
      if (failure === 'group') throw Error('group failed');
      groups.push(d); return d;
    },
    queue: { submit() { throw Error('must not submit'); }, writeBuffer() { throw Error('must not upload'); } },
  };
  const encoder = { beginComputePass(d) {
    const record = { name: d.label }; passes.push(record);
    return { setPipeline(p) { record.pipeline = p; }, setBindGroup(i, g) { record.group = g; },
      dispatchWorkgroups(n) { record.n = n; }, end() {} };
  } };
  return { device, encoder, buffers, layouts, groups, passes, modules, depth: () => depth };
}

const inputs = (capacity = 4, countF = 2, countB = 3, bodyCount = 2) => ({
  countF, countB, bodyCount, dt: 1 / 120,
  positions: external(capacity * 16), forces: external((countF + countB) * 16),
  vessel: external(48), energyStatus: external(16), frameStatus: external(16),
});

test('rigid reaction source keeps body-prefix forces, sticky root, exact dt0 and fresh publish', () => {
  for (const name of LiquidRigidReactionGpuAbi.ENTRIES) assert.match(source, new RegExp(`fn ${name}`));
  assert.match(source, /@workgroup_size\(64\)/);
  assert.match(source, /for \(var stride = 32u; stride > 0u; stride \/= 2u\)/);
  assert.match(source, /let forceIndex = lrr\.control\.x \+ i;/);
  assert.match(source, /i < lrr\.control\.y/);
  assert.match(source, /lrr\.dt == 0\.0/);
  assert.match(source, /atomicOr\(&lrrRoot\[0\], 1u\)/);
  assert.doesNotMatch(source, /atomicStore\(&lrrRoot\[0\], 0u\)/);
  assert.doesNotMatch(source, /clamp\(/);
  assert.match(source, /bitcast<vec4f>\(vec4u\(lrr\.frameId, accepted, 0u, 0u\)\)/);
  assert.match(source, /lrrWorking\[0\] = vec4f\(0\.0\);/);
  assert.doesNotMatch(source.split('fn publishRigidReaction')[1], /atomicOr/);
  assert.doesNotMatch(source.split('fn clearRigidReaction')[1].split('fn reduce')[0], /atomicOr/);
  assert.match(source, /cross\(r, lin\)/);
  assert.match(source, /abs\(v\) <= vec3f\(LRR_LOCAL\)/);
  const accumulation = source.split('fn accumulateRigidReaction')[1].split('fn validateRigidReaction')[0];
  assert.match(accumulation, /lrrWorking\[0\]\.xyz/);
  assert.match(accumulation, /lrrWorking\[1\]\.xyz/);
});

test('RHI retains per-entry layouts, owned buffer sizes and begin/accumulate/validate/publish order', async () => {
  const m = mock(), gpu = await createLiquidRigidReactionGpu(m.device, source, { capacity: 4 });
  assert.equal(m.modules[0].code, source);
  assert.equal(LiquidRigidReactionGpuAbi.UNIFORM_BYTES, 32);
  assert.equal(LiquidRigidReactionGpuAbi.FEEDBACK_BYTES, 48);
  assert.equal(m.layouts.length, 5);
  assert.deepEqual(m.layouts.map(l => l.entries.map(e => e.binding)), [...LiquidRigidReactionGpuAbi.ENTRY_BINDINGS]);
  assert.deepEqual(m.layouts[0].entries.map(e => e.buffer.type), ['storage']);
  assert.deepEqual(m.layouts[1].entries.map(e => e.buffer.minBindingSize), [32, 16, 16, 48, 16, 16, 16]);
  assert.equal(m.buffers[0].size, 32);
  assert.equal(m.buffers[0].usage, USAGE.STORAGE | USAGE.COPY_DST | USAGE.COPY_SRC);
  assert.equal(m.buffers[1].size, 2 * 1 * 16);
  assert.equal(m.buffers[1].usage, USAGE.STORAGE | USAGE.COPY_SRC);
  assert.equal(m.buffers[2].size, 48);
  assert.equal(gpu.feedback, m.buffers[2]);
  const a = inputs();
  const cleared = gpu.beginFrame(m.encoder);
  assert.deepEqual([...cleared.uniforms], []);
  const acc = gpu.encodeAccumulate(m.encoder, a);
  a.countF = 0;
  assert.deepEqual([...new Uint32Array(acc.uniforms[0].memory)],
    [...packRigidReactionParameters(2, 2, 3, 4, 1 / 120, 0)]);
  assert.equal(new Float32Array(acc.uniforms[0].memory)[4], Math.fround(1 / 120));
  const validated = gpu.encodeValidate(m.encoder, { frameStatus: a.frameStatus });
  assert.deepEqual([...validated.uniforms], []);
  const published = gpu.encodePublish(m.encoder, { frameStatus: a.frameStatus, frameId: 7 });
  assert.equal(new Uint32Array(published.uniforms[0].memory)[5], 7);
  assert.deepEqual(m.passes.map(p => p.name), [...LiquidRigidReactionGpuAbi.ENTRIES]);
  assert.deepEqual(m.passes.map(p => p.pipeline), [...LiquidRigidReactionGpuAbi.ENTRIES]);
  assert.deepEqual(m.passes.map(p => p.n), [1, 1, 1, 1, 1]);
  const boundSize = (group, binding) => group.entries.find(e => e.binding === binding).resource.size;
  assert.equal(boundSize(m.groups[1], 1), 3 * 16);
  assert.equal(boundSize(m.groups[1], 2), 5 * 16);
  assert.equal(boundSize(m.groups[1], 5), 32);
  assert.equal(boundSize(m.groups[2], 5), 32);
  assert.equal(m.depth(), 0);
  assert.doesNotThrow(() => m.device.queue);
  gpu.destroy(); gpu.destroy();
  assert.ok(m.buffers.slice(0, 3).every(b => b.destroyed));
  assert.ok(!acc.uniforms[0].destroyed);
  assert.ok(!published.uniforms[0].destroyed);
  assert.throws(() => gpu.feedback, /destroyed/);
  assert.throws(() => gpu.beginFrame(m.encoder), /destroyed/);
});

test('zero bodyCount still dispatches one reduce group; dt0 packs bitwise zero; 65 uses two groups', async () => {
  const m = mock(), gpu = await createLiquidRigidReactionGpu(m.device, source, { capacity: 65 });
  assert.equal(gpu.feedback.size, 48);
  assert.equal(m.buffers[1].size, 2 * 2 * 16);
  gpu.beginFrame(m.encoder);
  const zero = gpu.encodeAccumulate(m.encoder, {
    ...inputs(65, 0, 0, 0), positions: external(16), forces: external(16), dt: 0,
  });
  assert.equal(new Float32Array(zero.uniforms[0].memory)[4], 0);
  assert.deepEqual([...new Uint32Array(zero.uniforms[0].memory)],
    [...packRigidReactionParameters(0, 0, 0, 65, 0, 0)]);
  assert.equal(m.passes[1].n, 1);
  assert.equal(m.groups[1].entries.find(e => e.binding === 5).resource.size, 32);
  gpu.encodeAccumulate(m.encoder, inputs(65, 4, 65, 65));
  assert.equal(m.passes[3].n, 2);
  assert.equal(m.groups[3].entries.find(e => e.binding === 5).resource.size, 64);
});

test('resource/count/alias/frameId validation precedes allocation and encoding', async () => {
  const m = mock(), gpu = await createLiquidRigidReactionGpu(m.device, source, { capacity: 4 });
  gpu.beginFrame(m.encoder);
  const before = m.buffers.length;
  for (const mutate of [
    a => { a.positions = external(16); },
    a => { a.positions = gpu.feedback; },
    a => { a.forces = a.positions; },
    a => { a.vessel = a.energyStatus; },
    a => { a.frameStatus = a.vessel; },
    a => { a.positions.usage = 0; },
    a => { a.vessel = external(32); },
    a => { a.bodyCount = 4; },
    a => { a.countB = 5; },
    a => { a.countF = -1; },
    a => { a.dt = -1; },
    a => { a.dt = NaN; },
    a => { a.dt = 1e40; },
    a => { a.dt = 1e-50; },
    a => { a.bodyCount = 1.5; },
  ]) {
    const a = inputs(); mutate(a);
    assert.throws(() => gpu.encodeAccumulate(m.encoder, a));
    assert.equal(m.buffers.length, before);
  }
  const frame = inputs().frameStatus;
  assert.throws(() => gpu.encodeValidate(m.encoder, { frameStatus: gpu.feedback }));
  assert.throws(() => gpu.encodePublish(m.encoder, { frameStatus: frame, frameId: 0 }));
  assert.throws(() => gpu.encodePublish(m.encoder, { frameStatus: frame, frameId: -1 }));
  assert.throws(() => gpu.encodePublish(m.encoder, { frameStatus: gpu.feedback, frameId: 1 }));
  assert.throws(() => gpu.encodeAccumulate(null, inputs()), /encoder/);
  assert.equal(m.passes.length, 1);
  const grouped = mock('group'), owner = await createLiquidRigidReactionGpu(grouped.device, source, { capacity: 4 });
  assert.throws(() => owner.encodeAccumulate(grouped.encoder, inputs()), /group failed/);
  assert.equal(grouped.passes.length, 0);
  const uniforms = grouped.buffers.filter(b => b.usage === USAGE.UNIFORM);
  assert.equal(uniforms.length, 1);
  assert.ok(uniforms[0].destroyed);
  assert.ok(grouped.buffers.slice(0, 3).every(b => !b.destroyed));
  owner.destroy();
});

test('pipeline/scope/allocation failures release scratch and close validation scope; no queue', async () => {
  for (const failure of ['pipeline', 'scope', 'allocation']) {
    const m = mock(failure);
    await assert.rejects(createLiquidRigidReactionGpu(m.device, source, { capacity: 4 }), /failed/);
    assert.equal(m.depth(), 0);
    assert.ok(m.buffers.every(b => b.destroyed));
  }
  for (const capacity of [0, -1, 65537, 1.5])
    await assert.rejects(createLiquidRigidReactionGpu(mock().device, source, { capacity }), /capacity/);
  await assert.rejects(createLiquidRigidReactionGpu(mock().device, '   ', { capacity: 1 }), /WGSL/);
  assert.throws(() => packRigidReactionParameters(0, 0, 0, 65537, 0), /capacity/);
  assert.throws(() => packRigidReactionParameters(0, 2, 1, 4, 0), /bodyCount/);
  assert.throws(() => packRigidReactionParameters(65536, 1, 1, 4, 0), /count/);
  const live = mock();
  await createLiquidRigidReactionGpu(live.device, source, { capacity: 1 });
  assert.throws(() => live.device.queue.submit([]), /must not submit/);
  assert.throws(() => live.device.queue.writeBuffer(), /must not upload/);
});
