import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLiquidDensityGpu,
  LiquidDensityGpuAbi,
} from '../rhi/liquid-density-gpu.mjs';

const SOURCE = '// mock liquid-density source verbatim\n';
const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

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

const stepParams = {
  h: 0.1,
  mass: 1,
  restDensity: 1000,
  epsilon: 1e-6,
  maxVisits: 64,
};

test('createLiquidDensityGpu builds exact ABI bindings and entry order', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidDensityGpu(mock.device, SOURCE, {
    capacity: 8,
    bucketCount: 16,
    bufferUsage: USAGE,
    shaderStageCompute: 4,
  });
  assert.equal(mock.modules[0].code, SOURCE);
  assert.deepEqual(mock.pipelines.map((p) => p.entryPoint), [...LiquidDensityGpuAbi.ENTRY_POINTS]);
  const entries = mock.layouts[0].entries;
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.map((e) => e.binding), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(entries[0].buffer.type, 'uniform');
  assert.equal(entries[1].buffer.type, 'read-only-storage');
  for (const binding of [2, 3, 4, 5, 6, 7]) {
    assert.equal(entries[binding].buffer.type, 'storage');
  }
  const byLabel = Object.fromEntries(mock.buffers.map((b) => [b.label, b]));
  assert.equal(byLabel['liquid-density-committed'].size, 8 * 16);
  assert.equal(byLabel['liquid-density-frozen'].size, 8 * 16);
  assert.equal(byLabel['liquid-density-heads'].size, 16 * 4);
  assert.equal(byLabel['liquid-density-next'].size, 8 * 4);
  assert.equal(byLabel['liquid-density-constraints'].size, 8 * 16);
  assert.equal(byLabel['liquid-density-candidates'].size, 8 * 16);
  assert.equal(byLabel['liquid-density-status'].size, 16);
  await gpu.dispose();
});

test('upload validates local finite vec4 and writes only committed', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidDensityGpu(mock.device, SOURCE, {
    capacity: 4,
    bucketCount: 8,
    bufferUsage: USAGE,
  });
  const positions = new Float32Array([
    1, 2, 3, 9,
    -1, 0.5, 0.25, 8,
  ]);
  const out = gpu.upload(positions, 2);
  assert.equal(out.count, 2);
  assert.equal(out.revision, 1);
  assert.equal(out.committedPositions, gpu.committedPositions);
  assert.equal(mock.writes.length, 1);
  assert.equal(mock.writes[0].buffer.label, 'liquid-density-committed');
  assert.equal(mock.writes[0].size, 32);
  assert.equal(mock.submits.length, 0);

  assert.throws(() => gpu.upload(new Float32Array([1, 2, 3]), 1), /partial/);
  assert.throws(() => gpu.upload(new Float32Array(20), 5), /capacity|0\.\.4/);
  assert.throws(() => gpu.upload(new Float32Array([1e5, 0, 0, 1]), 1), /world-scale|local/);
  assert.throws(() => gpu.upload(new Float32Array([0, 0, 0, NaN]), 1), /finite/);
  assert.equal(mock.writes.length, 1);
  await gpu.dispose();
});

test('step copies committed to frozen then dispatches five ordered passes', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidDensityGpu(mock.device, SOURCE, {
    capacity: 8,
    bucketCount: 10,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1, 0.2, 0, 0, 1, 0.4, 0, 0, 1]), 3);
  mock.writes.length = 0;
  const result = gpu.step(stepParams);
  assert.equal(result.count, 3);
  assert.equal(result.status, gpu.status);
  assert.equal(result.committedPositions, gpu.committedPositions);
  assert.equal('ok' in result, false);

  assert.equal(mock.copies.length, 1);
  assert.equal(mock.copies[0].src.label, 'liquid-density-committed');
  assert.equal(mock.copies[0].dst.label, 'liquid-density-frozen');
  assert.equal(mock.copies[0].size, 48);

  assert.equal(mock.passes.length, 5);
  assert.deepEqual(mock.passes.map((p) => p.pipeline.entryPoint), [
    'clearCells', 'buildCells', 'densityLambda', 'projectPositions', 'commitPositions',
  ]);
  assert.deepEqual(mock.passes[0].dispatch, [1, 1, 1]); // max(10,4)/64
  assert.deepEqual(mock.passes[1].dispatch, [1, 1, 1]); // 3/64
  assert.equal(mock.submits.length, 1);

  const group = mock.bindGroups[0];
  assert.equal(group.entries.length, 8);
  assert.equal(group.entries[1].resource.size, 48);
  assert.equal(group.entries[3].resource.size, 12);
  assert.equal(group.entries[5].resource.size, 48);
  assert.equal(group.entries[7].resource.size, 48);
  assert.equal(group.entries[6].resource.size, 16);
  await gpu.dispose();
});

test('consecutive steps use distinct immutable params buffers', async () => {
  const mock = makeMockDevice();
  const gpu = await createLiquidDensityGpu(mock.device, SOURCE, {
    capacity: 4,
    bucketCount: 4,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), 1);
  gpu.step(stepParams);
  gpu.step({ ...stepParams, h: 0.2 });
  const params = mock.buffers.filter((b) => b.label === 'liquid-density-params');
  assert.equal(params.length, 2);
  assert.notEqual(params[0], params[1]);
  assert.equal(mock.bindGroups[0].entries[0].resource.buffer, params[0]);
  assert.equal(mock.bindGroups[1].entries[0].resource.buffer, params[1]);
  await gpu.dispose();
});

test('dispose waits for in-flight work before destroying resources', async () => {
  const pending = gate();
  const mock = makeMockDevice({ submitGate: pending });
  const gpu = await createLiquidDensityGpu(mock.device, SOURCE, {
    capacity: 4,
    bucketCount: 4,
    bufferUsage: USAGE,
  });
  gpu.upload(new Float32Array([0, 0, 0, 1]), 1);
  gpu.step(stepParams);
  const committed = gpu.committedPositions;
  const status = gpu.status;
  const params = mock.buffers.find((b) => b.label === 'liquid-density-params');
  const disposePromise = gpu.dispose();
  assert.equal(gpu.dispose(), disposePromise);
  await Promise.resolve();
  assert.equal(committed.destroyed, false);
  assert.equal(status.destroyed, false);
  assert.equal(params.destroyed, false);
  pending.release();
  await disposePromise;
  assert.equal(committed.destroyed, true);
  assert.equal(status.destroyed, true);
  assert.equal(params.destroyed, true);
  assert.throws(() => gpu.upload(new Float32Array([0, 0, 0, 1]), 1), /dispose/);
  assert.throws(() => gpu.step(stepParams), /dispose/);
  await gpu.dispose();
});

test('invalid creation and params never queue-write', async () => {
  const mock = makeMockDevice();
  await assert.rejects(
    () => createLiquidDensityGpu(mock.device, SOURCE, { capacity: 0, bucketCount: 4, bufferUsage: USAGE }),
    /capacity/,
  );
  assert.equal(mock.buffers.length, 0);
  assert.equal(mock.writes.length, 0);
  assert.equal(mock.submits.length, 0);

  const gpu = await createLiquidDensityGpu(mock.device, SOURCE, {
    capacity: 4,
    bucketCount: 4,
    bufferUsage: USAGE,
  });
  assert.throws(() => gpu.step({ ...stepParams, h: -1 }), /h/);
  assert.throws(() => gpu.step({ ...stepParams, maxVisits: 0 }), /maxVisits/);
  assert.throws(() => gpu.step({ ...stepParams, h: 1e100 }), /float32/);
  assert.throws(() => gpu.step({ ...stepParams, mass: 1e-100 }), /float32/);
  assert.throws(() => gpu.step({ ...stepParams, epsilon: 1e-100 }), /float32/);
  assert.equal(mock.submits.length, 0);
  assert.equal(mock.writes.filter((w) => w.buffer.label === 'liquid-density-params').length, 0);
  await gpu.dispose();
});

test('buffer validation remains scoped through allocation and cleans all resources', async () => {
  const mock = makeMockDevice({ validationBufferLabel: 'liquid-density-status' });
  await assert.rejects(() => createLiquidDensityGpu(mock.device, SOURCE,
    { capacity: 4, bucketCount: 4, bufferUsage: USAGE }), /buffer validation/);
  assert.ok(mock.buffers.length > 0);
  assert.ok(mock.buffers.every(b => b.destroyed));
});
test('rejected queue completion still retires uniforms safely', async () => {
  let reject;
  const pending = { promise: new Promise((_, fail) => { reject = fail; }) };
  const mock = makeMockDevice({ submitGate: pending });
  const gpu = await createLiquidDensityGpu(mock.device, SOURCE,
    { capacity: 4, bucketCount: 4, bufferUsage: USAGE });
  gpu.upload(new Float32Array([0, 0, 0, 1]), 1);
  gpu.step(stepParams);
  const uniform = mock.buffers.find(b => b.label === 'liquid-density-params');
  assert.equal(uniform.destroyed, false);
  reject(new Error('device lost'));
  await Promise.resolve(); await Promise.resolve();
  assert.equal(uniform.destroyed, true);
  await gpu.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
});

test('allocation failure destroys partial persistent buffers', async () => {
  const mock = makeMockDevice({ failBufferLabel: 'liquid-density-candidates' });
  await assert.rejects(
    () => createLiquidDensityGpu(mock.device, SOURCE, {
      capacity: 4,
      bucketCount: 4,
      bufferUsage: USAGE,
    }),
    /alloc fail/,
  );
  const persistent = mock.buffers.filter((b) => b.label.startsWith('liquid-density-')
    && b.label !== 'liquid-density-params');
  assert.ok(persistent.length > 0);
  assert.ok(persistent.every((b) => b.destroyed));
  assert.equal(mock.submits.length, 0);
});

test('module import does not require GPU globals', async () => {
  assert.equal(globalThis.GPUShaderStage, undefined);
  assert.equal(globalThis.GPUBufferUsage, undefined);
  assert.deepEqual(LiquidDensityGpuAbi.ENTRY_POINTS, [
    'clearCells', 'buildCells', 'densityLambda', 'projectPositions', 'commitPositions',
  ]);
  assert.equal(LiquidDensityGpuAbi.WORKGROUP, 64);
  assert.equal(LiquidDensityGpuAbi.BINDINGS.committedPositions, 7);
});
