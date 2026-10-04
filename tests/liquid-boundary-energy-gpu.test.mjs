import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidBoundaryEnergyGpu } from '../rhi/liquid-boundary-energy-gpu.mjs';
import { prepareBoundaryEnergyGpuCsr } from '../engine/water/boundary-energy-gpu-csr.mjs';

const source = readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8');
const physical = { spacing: .008, epsilon: .05, gammaFV: .0728, gammaFB: .031, gammaBV: .092, gammaBF: .047 };
const words = prepareBoundaryEnergyGpuCsr(new Float32Array(4), new Float32Array(4), physical).uniform;
const external = size => ({ size, usage: 128 });
function mock(failure) {
  const buffers = [], layouts = [], groups = [], passes = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; }, async popErrorScope() { depth--; return failure === 'scope' ? { message: 'scope failed' } : null; },
    createBindGroupLayout(d) { layouts.push(d); return d; }, createPipelineLayout(d) { return d; },
    createShaderModule(d) { assert.match(d.code, /binding\(8\)/); return d; },
    async createComputePipelineAsync(d) { if (failure === 'pipeline') throw Error('pipeline failed'); return d.compute.entryPoint; },
    createBuffer(d) {
      if (failure === 'allocation' && buffers.length === 1) throw Error('allocation failed');
      const memory = new ArrayBuffer(d.size);
      const b = { ...d, memory, destroyed: false, getMappedRange: () => memory,
        unmap() {}, destroy() { this.destroyed = true; } };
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
const inputs = () => ({ parameters: words.slice(), positions: external(64), published: external(64),
  frozen: external(64), offsets: external(12), neighbors: external(16) });

test('weighted entry layouts stay below eight storage buffers and bind separate volumes', async () => {
  const m = mock(), gpu = await createLiquidBoundaryEnergyGpu(m.device, source, { capacity: 4, weightedVolumes: true });
  assert.equal(m.layouts.length, 4);
  for (const layout of m.layouts) assert.ok(layout.entries.filter(e => e.buffer.type !== 'uniform').length <= 8);
  const a = { ...inputs(), volumes: external(16) };
  gpu.encode(m.encoder, a);
  assert.equal(m.groups.length, 4);
  assert.ok(!m.groups[0].entries.some(e => e.binding === 2 || e.binding === 3));
  assert.ok(m.groups.slice(0, 3).every(g => g.entries.find(e => e.binding === 9).resource.buffer === a.volumes));
  assert.ok(!m.groups[3].entries.some(e => e.binding === 9));
  for (const p of m.passes) assert.equal(p.group, m.groups[m.passes.indexOf(p)]);
  gpu.destroy();
});

test('weighted volume admission rejects invalid resources and aliases before commands', async () => {
  const m = mock(), gpu = await createLiquidBoundaryEnergyGpu(m.device, source, { capacity: 4, weightedVolumes: true });
  for (const volume of [undefined, external(4), external(20), { size: 16, usage: 0 }]) {
    const before = [m.buffers.length, m.groups.length, m.passes.length];
    assert.throws(() => gpu.encode(m.encoder, { ...inputs(), volumes: volume }), /volumes/);
    assert.deepEqual([m.buffers.length, m.groups.length, m.passes.length], before);
  }
  const a = inputs(); a.volumes = a.offsets;
  assert.throws(() => gpu.encode(m.encoder, a), /aliased/);
  gpu.destroy();
});

test('boundary RHI retains shared N force ABI and immutable per-encode parameters, without submitting', async () => {
  const m = mock(), gpu = await createLiquidBoundaryEnergyGpu(m.device, source, { capacity: 4 });
  assert.equal(m.layouts[0].entries.length, 9);
  assert.deepEqual(m.layouts[0].entries.slice(7).map(e => e.buffer.type), ['read-only-storage', 'read-only-storage']);
  const a = inputs(), first = gpu.encode(m.encoder, a);
  const packed = new Uint32Array(first.uniforms[0].memory);
  a.parameters[0] = 0;
  assert.equal(packed[0], 1);
  const second = gpu.encode(m.encoder, inputs());
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.equal(first.forces, a.published);
  assert.equal(first.status, gpu.status);
  assert.deepEqual(m.passes.slice(0, 4).map(p => p.name),
    ['clearSurfaceTension', 'densitySurfaceTension', 'forceSurfaceTension', 'publishSurfaceTension']);
  assert.ok(m.passes.every(p => p.n === 1));
  assert.equal(m.depth(), 0);
  gpu.destroy(); gpu.destroy();
  assert.ok(m.buffers.slice(0, 3).every(b => b.destroyed));
  assert.ok(!first.uniforms[0].destroyed); // Caller retires after its own fence.
  assert.throws(() => gpu.encode(m.encoder, inputs()), /destroyed/);
});

test('resource/count/alias validation precedes allocation and encoding; CSR contents stay GPU-owned', async () => {
  const m = mock(), gpu = await createLiquidBoundaryEnergyGpu(m.device, source, { capacity: 4 });
  for (const mutate of [
    a => { a.positions = external(16); }, a => { a.published = external(80); },
    a => { a.frozen = a.published; }, a => { a.positions.usage = 0; },
    a => { a.offsets.size = 3; }, a => { a.neighbors.size = 64000004; },
    a => { a.parameters = new Uint32Array(15); }, a => { a.parameters[1] = 5; },
  ]) {
    const a = inputs(); mutate(a); const count = m.buffers.length;
    assert.throws(() => gpu.encode(m.encoder, a)); assert.equal(m.buffers.length, count);
  }
  const malformed = inputs(); malformed.offsets = external(4);
  assert.doesNotThrow(() => gpu.encode(m.encoder, malformed)); // Shader rejects short rows and rolls back.
  gpu.destroy();
});

test('pipeline/scope/allocation failures release scratch and close validation scope', async () => {
  for (const failure of ['pipeline', 'scope', 'allocation']) {
    const m = mock(failure);
    await assert.rejects(createLiquidBoundaryEnergyGpu(m.device, source, { capacity: 4 }), /failed/);
    assert.equal(m.depth(), 0); assert.ok(m.buffers.every(b => b.destroyed));
  }
  for (const capacity of [0, -1, 65537, 1.5])
    await assert.rejects(createLiquidBoundaryEnergyGpu(mock().device, source, { capacity }), /capacity/);
});
