import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createLiquidBoundaryPoseGpu,
  packBoundaryPoseParameters,
  LiquidBoundaryPoseGpuAbi,
} from '../rhi/liquid-boundary-pose-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const contact = readFileSync(new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url), 'utf8');
const pose = readFileSync(new URL('../shaders/compute/liquid-boundary-pose.wgsl', import.meta.url), 'utf8');
const composed = `${contact}\n${pose}`;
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

const sources = () => ({ contact, pose });
const inputs = (capacity = 4, count = 3, bodyCount = 2) => ({
  count, bodyCount,
  positions: external(capacity * 16), vessel: external(48), frameStatus: external(16),
});

test('pose WGSL reuses contact rotation helpers and keeps sample.w as opaque padding', () => {
  assert.match(contact, /fn glassNormalizeQuat/);
  assert.match(contact, /fn glassRotateByQuat/);
  assert.doesNotMatch(pose, /fn glassNormalizeQuat/);
  assert.doesNotMatch(pose, /fn glassRotateByQuat/);
  assert.match(pose, /glassNormalizeQuat\(/);
  assert.match(pose, /glassRotateByQuat\(/);
  assert.match(pose, /posedSamples\[i\] = vec4f\(world, sample\.w\)/);
  assert.match(pose, /posedSamples\[i\] = sample;/);
  assert.doesNotMatch(pose, /let mass = sample\.w|sample\.w \* /);
  assert.match(pose, /atomicOr\(&frameStatus\[0\], 1u\)/);
  assert.doesNotMatch(pose, /atomicStore\(&frameStatus\[0\], 0u\)/);
  assert.match(pose, /abs\(length\(quaternion\) - 1\.0\) > 1\.0e-5/);
  assert.match(composed, /fn poseBoundarySamples/);
});

test('boundary pose RHI concatenates real contact+pose sources and retains pose16 ABI', async () => {
  const m = mock(), gpu = await createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 4 });
  assert.equal(m.modules[0].code, composed);
  assert.equal(m.modules[0].label, 'verbatim contact + boundary pose');
  assert.equal(LiquidBoundaryPoseGpuAbi.UNIFORM_BYTES, 16);
  assert.equal(LiquidBoundaryPoseGpuAbi.VESSEL_BYTES, 48);
  assert.equal(m.layouts[0].entries.length, 5);
  assert.deepEqual(m.layouts[0].entries.map(e => e.buffer.type), [
    'uniform', 'read-only-storage', 'read-only-storage', 'storage', 'storage',
  ]);
  assert.deepEqual(m.layouts[0].entries.map(e => e.buffer.minBindingSize), [16, 16, 48, 16, 16]);
  const a = inputs(), first = gpu.encode(m.encoder, a);
  const packed = new Uint32Array(first.uniforms[0].memory);
  a.count = 0;
  assert.deepEqual([...packed], [...packBoundaryPoseParameters(3, 2, 4)]);
  assert.equal(packed[3], 0);
  assert.equal(first.positions, gpu.positions);
  assert.equal(first.positions.usage, USAGE.STORAGE | USAGE.COPY_SRC);
  assert.equal(m.groups[0].entries[1].resource.size, 3 * 16);
  assert.equal(m.groups[0].entries[2].resource.size, 48);
  assert.equal(m.passes[0].name, 'poseBoundarySamples');
  assert.equal(m.passes[0].pipeline, 'poseBoundarySamples');
  assert.equal(m.passes[0].n, 1);
  const second = gpu.encode(m.encoder, inputs());
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.equal(m.depth(), 0);
  gpu.destroy(); gpu.destroy();
  assert.ok(m.buffers[0].destroyed);
  assert.ok(!first.uniforms[0].destroyed);
  assert.throws(() => gpu.encode(m.encoder, inputs()), /destroyed/);
});

test('zero count still dispatches one group; prefixes bind body then floor and preserve capacity tails', async () => {
  const m = mock(), gpu = await createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 65 });
  const zero = gpu.encode(m.encoder, { ...inputs(65, 0, 0), positions: external(16) });
  assert.deepEqual([...new Uint32Array(zero.uniforms[0].memory)], [0, 0, 65, 0]);
  assert.equal(m.groups[0].entries[1].resource.size, 16);
  assert.equal(m.passes[0].n, 1);
  gpu.encode(m.encoder, inputs(65, 10, 4));
  assert.equal(m.groups[1].entries[1].resource.size, 10 * 16);
  assert.deepEqual([...new Uint32Array(m.buffers.at(-1).memory)], [...packBoundaryPoseParameters(10, 4, 65)]);
  assert.equal(m.passes[1].n, 1);
  gpu.encode(m.encoder, inputs(65, 65, 65));
  assert.equal(m.passes[2].n, 2);
  assert.equal(gpu.positions.size, 65 * 16);
});

test('resource/count/alias validation precedes allocation and encoding', async () => {
  const m = mock(), gpu = await createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 4 });
  for (const mutate of [
    a => { a.positions = external(16); },
    a => { a.positions = gpu.positions; },
    a => { a.vessel = a.positions; },
    a => { a.frameStatus = a.vessel; },
    a => { a.positions.usage = 0; },
    a => { a.vessel = external(32); },
    a => { a.vessel = external(64); },
    a => { a.frameStatus = external(8); },
    a => { a.count = 5; },
    a => { a.bodyCount = 4; },
    a => { a.count = -1; },
    a => { a.bodyCount = -1; },
    a => { a.count = 1.5; },
  ]) {
    const a = inputs(); mutate(a); const n = m.buffers.length;
    assert.throws(() => gpu.encode(m.encoder, a)); assert.equal(m.buffers.length, n);
  }
  assert.throws(() => gpu.encode(null, inputs()), /encoder/);
  assert.equal(m.passes.length, 0);
  const grouped = mock('group'), owner = await createLiquidBoundaryPoseGpu(grouped.device, sources(), { capacity: 4 });
  assert.throws(() => owner.encode(grouped.encoder, inputs()), /group failed/);
  assert.equal(grouped.passes.length, 0);
  assert.ok(grouped.buffers.slice(1).every(b => b.destroyed));
  owner.destroy();
});

test('pipeline/scope/allocation failures release scratch and close validation scope', async () => {
  for (const failure of ['pipeline', 'scope', 'allocation']) {
    const m = mock(failure);
    await assert.rejects(createLiquidBoundaryPoseGpu(m.device, sources(), { capacity: 4 }), /failed/);
    assert.equal(m.depth(), 0); assert.ok(m.buffers.every(b => b.destroyed));
  }
  for (const capacity of [0, -1, 65537, 1.5])
    await assert.rejects(createLiquidBoundaryPoseGpu(mock().device, sources(), { capacity }), /capacity/);
  await assert.rejects(createLiquidBoundaryPoseGpu(mock().device, { contact: '   ', pose }, { capacity: 1 }), /WGSL/);
  await assert.rejects(createLiquidBoundaryPoseGpu(mock().device, { contact, pose: '   ' }, { capacity: 1 }), /WGSL/);
  assert.throws(() => packBoundaryPoseParameters(1, 0, 65537), /capacity/);
  assert.throws(() => packBoundaryPoseParameters(2, 3, 4), /bodyCount/);
});
