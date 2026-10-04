import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLiquidCapillaryGpu,
  LiquidCapillaryGpuAbi,
} from '../rhi/liquid-capillary-gpu.mjs';
import { packSurfaceEnergyParameters } from '../engine/water/surface-energy-reference.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const SOURCES = { energy: '// energy', kick: '// kick' };
const SCALARS = { spacing: 0.008, mass: 0.001, sigma: 0.07, epsilon: 0.05, maxVisits: 512 };

function mockDevice(hooks = {}) {
  const buffers = [], layouts = [], pipelines = [], modules = [], groups = [];
  const writes = [], submits = [];
  let scopeDepth = 0, validationError = hooks.validationError ?? null, failLabel = null;
  const device = {
    pushErrorScope(filter) { assert.equal(filter, 'validation'); scopeDepth++; },
    async popErrorScope() {
      assert.ok(scopeDepth > 0); scopeDepth--; return validationError;
    },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createPipelineLayout(desc) { return desc; },
    createShaderModule(desc) { modules.push(desc); return desc; },
    async createComputePipelineAsync(desc) {
      assert.equal(scopeDepth, 1);
      const pipeline = { entryPoint: desc.compute.entryPoint }; pipelines.push(pipeline); return pipeline;
    },
    createBuffer(desc) {
      if (failLabel && desc.label === failLabel) throw new Error(`alloc fail:${failLabel}`);
      const memory = new ArrayBuffer(desc.size);
      const buffer = {
        ...desc, destroyed: false, mappedAtCreation: !!desc.mappedAtCreation, memory,
        getMappedRange() {
          if (!this.mappedAtCreation) throw new Error('not mapped');
          return this.memory;
        },
        unmap() { this.mappedAtCreation = false; },
        destroy() { this.destroyed = true; },
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(desc) { groups.push(desc); return desc; },
    queue: {
      writeBuffer(...args) { writes.push(args); },
      submit(commands) { submits.push(commands); },
      onSubmittedWorkDone() { return Promise.resolve(); },
    },
  };
  return {
    device, buffers, layouts, pipelines, modules, groups, writes, submits,
    setFailLabel(label) { failLabel = label; },
    setValidationError(error) { validationError = error; },
    scopeDepth: () => scopeDepth,
  };
}

function encoder() {
  const ops = [];
  return {
    ops,
    copyBufferToBuffer(...args) { ops.push(['copy', ...args]); },
    beginComputePass(desc) {
      const pass = { label: desc.label, pipeline: null, group: null, dispatch: null };
      return {
        setPipeline(p) { pass.pipeline = p; },
        setBindGroup(i, g) { assert.equal(i, 0); pass.group = g; },
        dispatchWorkgroups(x) { pass.dispatch = x; ops.push(['pass', pass.label, pass.pipeline.entryPoint, x]); },
        end() {},
      };
    },
  };
}

function external(size = 32) {
  return { size, usage: USAGE.STORAGE, destroyed: false };
}

test('createLiquidCapillaryGpu builds energy/kick ABI and persistent scratch', async () => {
  const m = mockDevice();
  const gpu = await createLiquidCapillaryGpu(m.device, SOURCES, {
    capacity: 8, bufferUsage: USAGE, shaderStageCompute: 4,
  });
  assert.deepEqual(m.modules.map((mod) => mod.code), [SOURCES.energy, SOURCES.kick]);
  assert.deepEqual(m.pipelines.map((p) => p.entryPoint), [
    ...LiquidCapillaryGpuAbi.ENERGY_ENTRIES, LiquidCapillaryGpuAbi.KICK_ENTRY,
  ]);
  assert.equal(m.layouts[0].entries.length, 7);
  assert.equal(m.layouts[0].entries[0].buffer.minBindingSize, 48);
  assert.equal(m.layouts[0].entries[1].buffer.type, 'read-only-storage');
  assert.equal(m.layouts[0].entries[6].buffer.type, 'read-only-storage');
  assert.equal(m.layouts[1].entries.length, 6);
  assert.deepEqual(m.layouts[1].entries.slice(1, 4).map((e) => e.buffer.type), [
    'read-only-storage', 'read-only-storage', 'read-only-storage',
  ]);
  assert.equal(m.layouts[1].entries[4].buffer.type, 'storage');
  const scratch = m.buffers.filter((b) => !b.mappedAtCreation);
  assert.equal(scratch.length, 6);
  assert.ok(scratch.every((b) => b.size === 16 || b.size === 128));
  assert.equal(gpu.capacity, 8);
  assert.equal(gpu.velocities.size, 128);
  assert.equal(m.writes.length, 0);
  assert.equal(m.submits.length, 0);
});

test('encode snapshots frozen, orders five dispatches, packs immutable uniforms, never submits', async () => {
  const m = mockDevice();
  const gpu = await createLiquidCapillaryGpu(m.device, SOURCES, { capacity: 4, bufferUsage: USAGE });
  const before = m.buffers.length;
  const enc = encoder();
  const positions = external(64), velocities = external(64), frameStatus = external(16);
  const result = gpu.encode(enc, {
    positions, velocities, frameStatus, count: 3, dt: 1 / 120, ...SCALARS,
  });
  assert.equal(result.velocities, gpu.velocities);
  assert.equal(result.uniforms.length, 2);
  assert.ok(result.uniforms.every((u) => u.usage === USAGE.UNIFORM && !u.mappedAtCreation));
  const energyWords = new Uint32Array(result.uniforms[0].memory);
  assert.deepEqual([...energyWords], [...packSurfaceEnergyParameters(3, SCALARS)]);
  const kickWords = new Uint32Array(result.uniforms[1].memory);
  assert.deepEqual([...kickWords.slice(0, 2)], [3, 4]);
  assert.equal(new Float32Array(result.uniforms[1].memory)[2], Math.fround(1 / 120));
  assert.equal(kickWords[3], 0);
  const published = m.buffers.find((b) => b.label === 'capillary published accel');
  const frozen = m.buffers.find((b) => b.label === 'capillary frozen accel');
  assert.deepEqual(enc.ops[0], ['copy', published, 0, frozen, 0, 64]);
  assert.deepEqual(enc.ops.slice(1).map((op) => [op[1], op[2], op[3]]), [
    ['clearSurfaceTension', 'clearSurfaceTension', 1],
    ['densitySurfaceTension', 'densitySurfaceTension', 1],
    ['forceSurfaceTension', 'forceSurfaceTension', 1],
    ['publishSurfaceTension', 'publishSurfaceTension', 1],
    ['kickSurfaceEnergy', 'kickSurfaceEnergy', 1],
  ]);
  assert.equal(m.buffers.length, before + 2);
  assert.equal(m.writes.length, 0);
  assert.equal(m.submits.length, 0);
  assert.equal(m.groups[0].entries[1].resource.buffer, positions);
  assert.equal(m.groups[1].entries[1].resource.buffer, velocities);
  assert.equal(m.groups[1].entries[2].resource.buffer, published);
  assert.equal(m.groups[1].entries[5].resource.buffer, frameStatus);
});

test('count zero still dispatches validation workgroups and reuses scratch', async () => {
  const m = mockDevice();
  const gpu = await createLiquidCapillaryGpu(m.device, SOURCES, { capacity: 2, bufferUsage: USAGE });
  const enc = encoder();
  const first = gpu.encode(enc, {
    positions: external(16), velocities: external(16), frameStatus: external(16),
    count: 0, dt: 0, ...SCALARS,
  });
  assert.ok(enc.ops.slice(1).every((op) => op[3] >= 1));
  assert.equal(new Float32Array(first.uniforms[1].memory)[2], 0);
  const before = m.buffers.length;
  const second = gpu.encode(encoder(), {
    positions: external(32), velocities: external(32), frameStatus: external(16),
    count: 2, dt: 0.5, ...SCALARS,
  });
  assert.equal(second.velocities, first.velocities);
  assert.equal(m.buffers.length, before + 2);
});

test('malformed inputs reject before encoder resources or commands', async () => {
  const m = mockDevice();
  const gpu = await createLiquidCapillaryGpu(m.device, SOURCES, { capacity: 2, bufferUsage: USAGE });
  const allocations = m.buffers.length;
  const enc = encoder();
  const good = {
    positions: external(32), velocities: external(32), frameStatus: external(16),
    count: 1, dt: 0.01, ...SCALARS,
  };
  assert.throws(() => gpu.encode(null, good), /encoder/);
  assert.throws(() => gpu.encode(enc, { ...good, count: 3 }), /count|capacity|surface energy/);
  assert.throws(() => gpu.encode(enc, { ...good, dt: -1 }), /dt/);
  assert.throws(() => gpu.encode(enc, { ...good, dt: 1e-50 }), /dt/);
  assert.throws(() => gpu.encode(enc, { ...good, positions: { size: 8, usage: USAGE.STORAGE } }), /positions/);
  assert.throws(() => gpu.encode(enc, { ...good, velocities: gpu.velocities }), /alias/);
  assert.throws(() => gpu.encode(enc, { ...good, spacing: 0 }), /scalar/);
  assert.equal(enc.ops.length, 0);
  assert.equal(m.buffers.length, allocations);
  assert.equal(m.writes.length, 0);
  assert.equal(m.submits.length, 0);
});

test('partial creation cleans owned buffers and destroy is idempotent', async () => {
  const m = mockDevice();
  m.setFailLabel('capillary kicked velocities');
  await assert.rejects(
    createLiquidCapillaryGpu(m.device, SOURCES, { capacity: 2, bufferUsage: USAGE }),
    /alloc fail/,
  );
  assert.equal(m.scopeDepth(), 0);
  assert.ok(m.buffers.every((b) => b.destroyed));

  const ok = mockDevice();
  const gpu = await createLiquidCapillaryGpu(ok.device, SOURCES, { capacity: 2, bufferUsage: USAGE });
  const enc = encoder();
  const packed = gpu.encode(enc, {
    positions: external(32), velocities: external(32), frameStatus: external(16),
    count: 1, dt: 0, ...SCALARS,
  });
  gpu.destroy();
  gpu.destroy();
  const persistent = ok.buffers.filter((b) => [
    'capillary density', 'capillary candidate', 'capillary energy status',
    'capillary published accel', 'capillary frozen accel', 'capillary kicked velocities',
  ].includes(b.label));
  assert.equal(persistent.length, 6);
  assert.ok(persistent.every((b) => b.destroyed));
  assert.ok(packed.uniforms.every((u) => !u.destroyed));
  assert.throws(() => gpu.encode(enc, {
    positions: external(32), velocities: external(32), frameStatus: external(16),
    count: 1, dt: 0, ...SCALARS,
  }), /destroyed/);
});

test('creation rejects bad capacity/sources before GPU allocation', async () => {
  for (const args of [
    [{}, { capacity: 0, bufferUsage: USAGE }],
    [{ energy: '', kick: '//k' }, { capacity: 1, bufferUsage: USAGE }],
    [{ energy: '//e', kick: '   ' }, { capacity: 1, bufferUsage: USAGE }],
    [{ energy: '//e', kick: '//k' }, { capacity: 513, bufferUsage: USAGE }],
  ]) {
    const m = mockDevice();
    await assert.rejects(createLiquidCapillaryGpu(m.device, args[0], args[1]));
    assert.equal(m.buffers.length, 0);
  }
});
