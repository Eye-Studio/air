import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMotionFixtures } from '../native/tools/liquid-motion-fixture.mjs';
import {
  createLiquidMotionGpu,
  LiquidMotionGpuAbi,
} from '../rhi/liquid-motion-gpu.mjs';

const SOURCE = '// mock liquid-glass-contact + liquid-motion source verbatim\n';
const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

function makeValidParameters(overrides = {}) {
  const base = new Float32Array([
    0, -9.81, 0, 0.01,
    0.04, 0.045, 0.12, 0.004,
    0.001, 1e-6, 0.02, 0,
    0, 0, 0, 0,
    0, 0, 0, 1,
    0, 0, 0, 0,
    0, 0, 0, 1,
  ]);
  for (const [key, value] of Object.entries(overrides)) {
    const index = Number(key);
    base[index] = value;
  }
  return base;
}

function makeMockDevice(hooks = {}) {
  const buffers = [];
  const writes = [];
  const submits = [];
  const copies = [];
  const passes = [];
  const bindGroups = [];
  const pipelines = [];
  const modules = [];
  const layouts = [];
  let failLabel = hooks.failBufferLabel || null;
  let submitGate = hooks.submitGate || null;
  let scopeDepth = 0;
  let validationError = hooks.validationError || null;

  const device = {
    pushErrorScope(filter) {
      assert.equal(filter, 'validation');
      scopeDepth += 1;
    },
    async popErrorScope() {
      assert.ok(scopeDepth > 0);
      scopeDepth -= 1;
      return validationError;
    },
    createBindGroupLayout(desc) {
      layouts.push(desc);
      return { kind: 'bgl', desc };
    },
    createPipelineLayout(desc) {
      return { kind: 'pll', desc };
    },
    createShaderModule(desc) {
      modules.push(desc);
      return { kind: 'module', code: desc.code };
    },
    async createComputePipelineAsync(desc) {
      const pipeline = { kind: 'pipeline', entryPoint: desc.compute.entryPoint, desc };
      pipelines.push(pipeline);
      return pipeline;
    },
    createBuffer(desc) {
      if (desc.label === hooks.validationBufferLabel) validationError = new Error('buffer validation');
      if (failLabel && desc.label === failLabel) {
        throw new Error(`alloc fail:${failLabel}`);
      }
      const buffer = {
        label: desc.label,
        size: desc.size,
        usage: desc.usage,
        mappedAtCreation: !!desc.mappedAtCreation,
        destroyed: false,
        _map: null,
        getMappedRange() {
          if (!this.mappedAtCreation) throw new Error('not mapped');
          this._map = new ArrayBuffer(this.size);
          return this._map;
        },
        unmap() {
          this.mappedAtCreation = false;
        },
        destroy() {
          this.destroyed = true;
        },
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(desc) {
      bindGroups.push(desc);
      return desc;
    },
    createCommandEncoder() {
      const encoder = {
        copyBufferToBuffer(src, srcOffset, dst, dstOffset, size) {
          copies.push({ src, srcOffset, dst, dstOffset, size });
        },
        beginComputePass(desc) {
          const pass = {
            label: desc?.label,
            pipeline: null,
            bindGroup: null,
            dispatch: null,
            setPipeline(p) { this.pipeline = p; },
            setBindGroup(index, group) {
              assert.equal(index, 0);
              this.bindGroup = group;
            },
            dispatchWorkgroups(x, y, z) { this.dispatch = [x, y, z]; },
            end() { passes.push(this); },
          };
          return pass;
        },
        finish() {
          return { kind: 'commands', copies: copies.slice(), passes: passes.slice() };
        },
      };
      return encoder;
    },
    queue: {
      writeBuffer(buffer, offset, data, dataOffset = 0, size) {
        writes.push({ buffer, offset, data, dataOffset, size });
      },
      submit(commands) {
        submits.push(commands);
        if (submitGate) return;
      },
      onSubmittedWorkDone() {
        if (submitGate) return submitGate.promise;
        return Promise.resolve();
      },
    },
  };

  return {
    device,
    buffers,
    writes,
    submits,
    copies,
    passes,
    bindGroups,
    pipelines,
    modules,
    layouts,
    setFailLabel(label) { failLabel = label; },
    setValidationError(err) { validationError = err; },
    setSubmitGate(gate) { submitGate = gate; },
  };
}

function gate() {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { promise, release: () => release() };
}

test('production packets including exact quarter turn fit the owner ABI', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, { capacity: 8, bufferUsage: USAGE });
  for (const f of makeMotionFixtures().filter(f => !f.expectFailure)) {
    gpu.upload(new Float32Array(f.positions), new Float32Array(f.velocities), f.limits[0]);
    gpu.step(new Float32Array(f.parameters), f.limits[1]);
    const uniform = mock.buffers.filter(b => b.label === 'liquid-motion-params').at(-1);
    assert.deepEqual(Array.from(new Float32Array(uniform._map, 0, 28)), f.parameters);
    assert.deepEqual(Array.from(new Uint32Array(uniform._map, 112, 4)), f.limits);
  }
  const collapsed = makeValidParameters();
  collapsed[7] = collapsed[6];
  assert.throws(() => gpu.step(collapsed, 32), /cavity/);
  await gpu.dispose();
});

test('raw paused parameters reject endpoint translation and rotation before submit', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, { capacity: 1, bufferUsage: USAGE });
  for (const overrides of [{ 3: 0, 20: 1 }, { 3: 0, 24: 1 }, { 3: 0, 10: .01 }]) {
    assert.throws(() => gpu.step(makeValidParameters({ 10: 0, ...overrides }), 4), /paused/);
  }
  assert.equal(mock.submits.length, 0);
  gpu.step(makeValidParameters({ 3: 0, 10: 0, 27: -1 }), 4);
  await gpu.dispose();
});

test('createLiquidMotionGpu builds exact ABI bindings and entry order', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 8,
    bufferUsage: USAGE,
    shaderStageCompute: 4,
  });
  assert.equal(mock.modules[0].code, SOURCE);
  assert.deepEqual(mock.pipelines.map((p) => p.entryPoint), [...LiquidMotionGpuAbi.ENTRY_POINTS]);
  const entries = mock.layouts[0].entries;
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.map((e) => e.binding), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(entries[0].buffer.type, 'uniform');
  assert.equal(entries[1].buffer.type, 'read-only-storage');
  assert.equal(entries[2].buffer.type, 'read-only-storage');
  for (const binding of [3, 4, 5, 6, 7]) {
    assert.equal(entries[binding].buffer.type, 'storage');
  }
  const byLabel = Object.fromEntries(mock.buffers.map((b) => [b.label, b]));
  assert.equal(byLabel['liquid-motion-published-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-motion-published-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-motion-frozen-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-motion-frozen-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-motion-candidate-positions'].size, 8 * 16);
  assert.equal(byLabel['liquid-motion-candidate-velocities'].size, 8 * 16);
  assert.equal(byLabel['liquid-motion-status'].size, 16);
  await gpu.dispose();
});

test('upload validates both arrays before any queue write', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 4,
    bufferUsage: USAGE,
  });
  const positions = new Float32Array([
    1, 2, 3, 9,
    -1, 0.5, 0.25, 8,
  ]);
  const velocities = new Float32Array([
    0.1, -0.2, 0.3, 0,
    0, 0, 0, 0,
  ]);
  const out = gpu.upload(positions, velocities, 2);
  assert.equal(out.count, 2);
  assert.equal(out.revision, 1);
  assert.equal(out.positions, gpu.positions);
  assert.equal(out.velocities, gpu.velocities);
  assert.equal(mock.writes.length, 2);
  assert.equal(mock.writes[0].buffer.label, 'liquid-motion-published-positions');
  assert.equal(mock.writes[1].buffer.label, 'liquid-motion-published-velocities');
  assert.equal(mock.writes[0].size, 32);
  assert.equal(mock.writes[1].size, 32);
  assert.equal(mock.submits.length, 0);

  const writeCount = mock.writes.length;
  assert.throws(
    () => gpu.upload(new Float32Array([1, 2, 3, 1]), new Float32Array([0, NaN, 0, 0]), 1),
    /finite/,
  );
  assert.equal(mock.writes.length, writeCount);

  assert.throws(() => gpu.upload(new Float32Array([1, 2, 3]), new Float32Array(4), 1), /partial/);
  assert.throws(() => gpu.upload(new Float32Array(20), new Float32Array(20), 5), /capacity|0\.\.4/);
  assert.throws(
    () => gpu.upload(new Float32Array([1e5, 0, 0, 1]), new Float32Array(4), 1),
    /world-scale|local/,
  );
  assert.equal(mock.writes.length, writeCount);
  await gpu.dispose();
});

test('step copies published to frozen then dispatches three ordered passes', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 8,
    bufferUsage: USAGE,
  });
  gpu.upload(
    new Float32Array([0, 0, 0, 1, 0.2, 0, 0, 1, 0.4, 0, 0, 1]),
    new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    3,
  );
  mock.writes.length = 0;
  const result = gpu.step(makeValidParameters(), 64);
  assert.equal(result.count, 3);
  assert.equal(result.status, gpu.status);
  assert.equal(result.positions, gpu.positions);
  assert.equal(result.velocities, gpu.velocities);
  assert.equal('ok' in result, false);

  assert.equal(mock.copies.length, 2);
  assert.equal(mock.copies[0].src.label, 'liquid-motion-published-positions');
  assert.equal(mock.copies[0].dst.label, 'liquid-motion-frozen-positions');
  assert.equal(mock.copies[0].size, 48);
  assert.equal(mock.copies[1].src.label, 'liquid-motion-published-velocities');
  assert.equal(mock.copies[1].dst.label, 'liquid-motion-frozen-velocities');
  assert.equal(mock.copies[1].size, 48);

  assert.equal(mock.passes.length, 3);
  assert.deepEqual(mock.passes.map((p) => p.pipeline.entryPoint), [
    'clearMotion', 'predictLiquid', 'commitMotion',
  ]);
  assert.deepEqual(mock.passes[0].dispatch, [1, 1, 1]);
  assert.deepEqual(mock.passes[1].dispatch, [1, 1, 1]);
  assert.deepEqual(mock.passes[2].dispatch, [1, 1, 1]);
  assert.equal(mock.submits.length, 1);

  const group = mock.bindGroups[0];
  assert.equal(group.entries.length, 8);
  assert.equal(group.entries[0].resource.size, 128);
  assert.equal(group.entries[1].resource.size, 48);
  assert.equal(group.entries[2].resource.size, 48);
  assert.equal(group.entries[3].resource.size, 48);
  assert.equal(group.entries[4].resource.size, 48);
  assert.equal(group.entries[5].resource.size, 16);
  assert.equal(group.entries[6].resource.size, 48);
  assert.equal(group.entries[7].resource.size, 48);

  const params = mock.buffers.find((b) => b.label === 'liquid-motion-params');
  const words = new Uint32Array(params._map);
  const floats = new Float32Array(params._map);
  assert.equal(floats[3], Math.fround(0.01));
  assert.equal(words[28], 3);
  assert.equal(words[29], 64);
  assert.equal(words[30], 0);
  assert.equal(words[31], 0);
  await gpu.dispose();
});

test('count 0 skips copies, keeps min-16 bindings, clearMotion one group', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 4,
    bufferUsage: USAGE,
  });
  const out = gpu.upload(new Float32Array(0), new Float32Array(0), 0);
  assert.equal(out.count, 0);
  assert.equal(mock.writes.length, 0);
  const result = gpu.step(makeValidParameters(), 1);
  assert.equal(result.count, 0);
  assert.equal(mock.copies.length, 0);
  assert.equal(mock.passes.length, 3);
  assert.deepEqual(mock.passes[0].dispatch, [1, 1, 1]);
  assert.deepEqual(mock.passes[1].dispatch, [0, 1, 1]);
  assert.deepEqual(mock.passes[2].dispatch, [0, 1, 1]);
  const group = mock.bindGroups[0];
  for (const binding of [1, 2, 3, 4, 6, 7]) {
    assert.equal(group.entries[binding].resource.size, 16);
  }
  await gpu.dispose();
});

test('consecutive steps use distinct immutable params buffers', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 4,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array([0, 0, 0, 0]), 1);
  gpu.step(makeValidParameters(), 8);
  gpu.step(makeValidParameters({ 3: 0.02 }), 16);
  const params = mock.buffers.filter((b) => b.label === 'liquid-motion-params');
  assert.equal(params.length, 2);
  assert.notEqual(params[0], params[1]);
  assert.equal(mock.bindGroups[0].entries[0].resource.buffer, params[0]);
  assert.equal(mock.bindGroups[1].entries[0].resource.buffer, params[1]);
  await gpu.dispose();
});

test('dispose waits for in-flight work before destroying resources', async () => {
  const pending = gate();
  const mock = makeMockDevice({ submitGate: pending });
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 4,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array([0, 0, 0, 0]), 1);
  gpu.step(makeValidParameters(), 4);
  const positions = gpu.positions;
  const velocities = gpu.velocities;
  const status = gpu.status;
  const params = mock.buffers.find((b) => b.label === 'liquid-motion-params');
  const disposePromise = gpu.dispose();
  assert.equal(gpu.dispose(), disposePromise);
  await Promise.resolve();
  assert.equal(positions.destroyed, false);
  assert.equal(velocities.destroyed, false);
  assert.equal(status.destroyed, false);
  assert.equal(params.destroyed, false);
  pending.release();
  await disposePromise;
  assert.equal(positions.destroyed, true);
  assert.equal(velocities.destroyed, true);
  assert.equal(status.destroyed, true);
  assert.equal(params.destroyed, true);
  assert.throws(
    () => gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array([0, 0, 0, 0]), 1),
    /dispose/,
  );
  assert.throws(() => gpu.step(makeValidParameters(), 4), /dispose/);
  await gpu.dispose();
});

test('invalid creation and params never queue-write', async () => {
  const mock = makeMockDevice();
  await assert.rejects(
    () => createLiquidMotionGpu(mock.device, SOURCE, { capacity: 0, bufferUsage: USAGE }),
    /capacity/,
  );
  assert.equal(mock.buffers.length, 0);
  assert.equal(mock.writes.length, 0);
  assert.equal(mock.submits.length, 0);

  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 4,
    bufferUsage: USAGE,
  });
  assert.throws(() => gpu.step(makeValidParameters({ 3: -0.1 }), 4), /dt/);
  assert.throws(() => gpu.step(makeValidParameters({ 3: 1.1 }), 4), /dt/);
  assert.throws(() => gpu.step(makeValidParameters({ 4: 0 }), 4), /inner/);
  assert.throws(() => gpu.step(makeValidParameters({ 5: 0.03 }), 4), /outer/);
  assert.throws(() => gpu.step(makeValidParameters({ 10: Math.PI }), 4), /angularPath/);
  assert.throws(() => gpu.step(makeValidParameters({ 16: 0, 17: 0, 18: 0, 19: 0 }), 4), /quaternion/);
  assert.throws(() => gpu.step(makeValidParameters(), 0), /maxWork/);
  // Float32Array packs 1e-100 to 0 and MAX_VALUE to Infinity before validation.
  assert.throws(() => gpu.step(makeValidParameters({ 8: 1e-100 }), 4), /positive/);
  assert.throws(() => gpu.step(makeValidParameters({ 8: Number.MAX_VALUE }), 4), /finite/);
  assert.equal(mock.submits.length, 0);
  assert.equal(mock.writes.filter((w) => w.buffer.label === 'liquid-motion-params').length, 0);
  await gpu.dispose();
});

test('buffer validation remains scoped through allocation and cleans all resources', async () => {
  const mock = makeMockDevice({ validationBufferLabel: 'liquid-motion-status' });
  await assert.rejects(
    () => createLiquidMotionGpu(mock.device, SOURCE, { capacity: 4, bufferUsage: USAGE }),
    /buffer validation/,
  );
  assert.ok(mock.buffers.length > 0);
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('rejected queue completion still retires uniforms safely', async () => {
  let reject;
  const pending = { promise: new Promise((_, fail) => { reject = fail; }) };
  const mock = makeMockDevice({ submitGate: pending });
  const gpu = await createLiquidMotionGpu(mock.device, SOURCE, {
    capacity: 4,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), new Float32Array([0, 0, 0, 0]), 1);
  gpu.step(makeValidParameters(), 4);
  const uniform = mock.buffers.find((b) => b.label === 'liquid-motion-params');
  assert.equal(uniform.destroyed, false);
  reject(new Error('device lost'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(uniform.destroyed, true);
  await gpu.dispose();
  assert.ok(mock.buffers.every((b) => b.destroyed));
});

test('allocation failure destroys partial persistent buffers', async () => {
  const mock = makeMockDevice({ failBufferLabel: 'liquid-motion-candidate-velocities' });
  await assert.rejects(
    () => createLiquidMotionGpu(mock.device, SOURCE, {
      capacity: 4,
      bufferUsage: USAGE,
    }),
    /alloc fail/,
  );
  const persistent = mock.buffers.filter((b) => b.label.startsWith('liquid-motion-')
    && b.label !== 'liquid-motion-params');
  assert.ok(persistent.length > 0);
  assert.ok(persistent.every((b) => b.destroyed));
  assert.equal(mock.submits.length, 0);
});

test('module import does not require GPU globals', async () => {
  assert.equal(globalThis.GPUShaderStage, undefined);
  assert.equal(globalThis.GPUBufferUsage, undefined);
  assert.deepEqual(LiquidMotionGpuAbi.ENTRY_POINTS, [
    'clearMotion', 'predictLiquid', 'commitMotion',
  ]);
  assert.equal(LiquidMotionGpuAbi.WORKGROUP, 64);
  assert.equal(LiquidMotionGpuAbi.PARAMS_BYTES, 128);
  assert.equal(LiquidMotionGpuAbi.BINDINGS.publishedVelocities, 7);
});
