import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createLiquidBoundaryKickGpu,
  packBoundaryKickParameters,
  LiquidBoundaryKickGpuAbi,
} from '../rhi/liquid-boundary-kick-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const source = readFileSync(new URL('../shaders/compute/liquid-boundary-kick.wgsl', import.meta.url), 'utf8');
const energy = readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8');
const external = (size, usage = USAGE.STORAGE) => ({ size, usage });

function mock(failure) {
  const buffers = [], layouts = [], groups = [], passes = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; },
    async popErrorScope() { depth--; return failure === 'scope' ? { message: 'scope failed' } : null; },
    createBindGroupLayout(d) { layouts.push(d); return d; },
    createPipelineLayout(d) { return d; },
    createShaderModule(d) { assert.match(d.code, /kickBoundaryForce/); return d; },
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
    createBindGroup(d) { groups.push(d); return d; },
    queue: { submit() { throw Error('must not submit'); }, writeBuffer() { throw Error('must not upload'); } },
  };
  const encoder = { beginComputePass(d) {
    const record = { name: d.label }; passes.push(record);
    return { setPipeline(p) { record.pipeline = p; }, setBindGroup(i, g) { record.group = g; },
      dispatchWorkgroups(n) { record.n = n; }, end() {} };
  } };
  return { device, encoder, buffers, layouts, groups, passes, depth: () => depth };
}

const inputs = (capacity = 4, countF = 2, countB = 1) => ({
  countF, countB, dt: 1 / 120, mass: .000512,
  positions: external(capacity * 16), velocities: external(capacity * 16),
  forces: external(capacity * 16), status: external(16),
  offsets: external((capacity + 1) * 4), frameStatus: external(16),
});

test('kick mass is authored independently of geometry padding and CSR uses true edge count', () => {
  assert.match(energy, /let fluidI = i < countF;/);
  assert.doesNotMatch(energy, /positions\[i\]\.w/);
  assert.match(source, /offsets\[n\]/);
  assert.match(source, /energyStatus\[2\] != offsets\[n\]/);
  assert.doesNotMatch(source, /count \* count|n \* n/);
  assert.match(source, /var delta = force.xyz \/ mass/);
  assert.match(source, /force\[axis\] \* \(params.time.x \/ mass\)/);
  assert.match(source, /let mass = params.time.y/);
  assert.doesNotMatch(source, /let mass = position.w/);
  assert.match(source, /fn publishBoundaryKick/);
});

test('boundary kick RHI retains frozen kick32 ABI and distinct velocities, without submitting', async () => {
  const m = mock(), gpu = await createLiquidBoundaryKickGpu(m.device, source, { capacity: 4 });
  assert.equal(LiquidBoundaryKickGpuAbi.UNIFORM_BYTES, 32);
  assert.equal(m.layouts[0].entries.length, 9);
  assert.equal(m.layouts[0].entries[0].buffer.minBindingSize, 32);
  assert.equal(m.layouts[0].entries[5].buffer.minBindingSize, 4);
  assert.deepEqual(m.layouts[0].entries.map(e => e.buffer.type), [
    'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
    'read-only-storage', 'read-only-storage', 'storage', 'storage', 'storage',
  ]);
  const a = inputs(), first = gpu.encode(m.encoder, a);
  const packed = new Uint32Array(first.uniforms[0].memory);
  a.countF = 0;
  assert.deepEqual([...packed], [...packBoundaryKickParameters(2, 1, 4, 1 / 120, .000512)]);
  assert.equal(new Float32Array(first.uniforms[0].memory)[4], Math.fround(1 / 120));
  assert.equal(first.velocities, gpu.velocities);
  assert.equal(first.forces, a.forces);
  assert.equal(m.groups[0].entries[5].resource.size, (2 + 1 + 1) * 4);
  assert.equal(m.passes[0].name, 'kickBoundaryForce');
  assert.equal(m.passes[0].pipeline, 'kickBoundaryForce');
  assert.equal(m.passes[0].n, 1);
  assert.equal(m.passes[1].name, 'publishBoundaryKick');
  const second = gpu.encode(m.encoder, inputs());
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.equal(m.depth(), 0);
  gpu.destroy(); gpu.destroy();
  assert.ok(m.buffers.slice(0, 2).every(b => b.destroyed));
  assert.ok(!first.uniforms[0].destroyed);
  assert.throws(() => gpu.encode(m.encoder, inputs()), /destroyed/);
});

test('dt0 packs bitwise zero and still dispatches capacity lanes; count zero binds one offset', async () => {
  const m = mock(), gpu = await createLiquidBoundaryKickGpu(m.device, source, { capacity: 65 });
  const zero = gpu.encode(m.encoder, { ...inputs(65, 0, 0), dt: 0 });
  assert.equal(new Float32Array(zero.uniforms[0].memory)[4], 0);
  assert.equal(m.groups[0].entries[5].resource.size, 4);
  assert.equal(m.passes[0].n, 2);
  const before = m.buffers.length;
  gpu.encode(m.encoder, inputs(65, 10, 5));
  assert.equal(m.groups[1].entries[5].resource.size, 16 * 4);
  assert.equal(m.buffers.length, before + 1);
});

test('resource/count/alias validation precedes allocation and encoding', async () => {
  const m = mock(), gpu = await createLiquidBoundaryKickGpu(m.device, source, { capacity: 4 });
  for (const mutate of [
    a => { a.positions = external(16); },
    a => { a.velocities = gpu.velocities; },
    a => { a.forces = a.positions; },
    a => { a.positions.usage = 0; },
    a => { a.offsets.size = 4; },
    a => { a.status.size = 32; },
    a => { a.countB = 5; },
    a => { a.dt = -1; },
    a => { a.dt = 1e-50; },
    a => { a.mass = 0; },
    a => { a.mass = -1; },
    a => { a.mass = NaN; },
    a => { a.mass = 1e-50; },
    a => { a.mass = 1e-40; },
    a => { a.mass = 1e40; },
    a => { a.maxEdges = 0; },
    a => { a.maxEdges = 16000001; },
  ]) {
    const a = inputs(); mutate(a); const count = m.buffers.length;
    assert.throws(() => gpu.encode(m.encoder, a)); assert.equal(m.buffers.length, count);
  }
  assert.throws(() => gpu.encode(null, inputs()), /encoder/);
  assert.equal(m.passes.length, 0);
});

test('pipeline/scope/allocation failures release scratch and close validation scope', async () => {
  for (const failure of ['pipeline', 'scope', 'allocation']) {
    const m = mock(failure);
    await assert.rejects(createLiquidBoundaryKickGpu(m.device, source, { capacity: 4 }), /failed/);
    assert.equal(m.depth(), 0); assert.ok(m.buffers.every(b => b.destroyed));
  }
  for (const capacity of [0, -1, 65537, 1.5])
    await assert.rejects(createLiquidBoundaryKickGpu(mock().device, source, { capacity }), /capacity/);
  await assert.rejects(createLiquidBoundaryKickGpu(mock().device, '   ', { capacity: 1 }), /WGSL/);
});
