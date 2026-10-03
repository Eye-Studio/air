import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidSurfaceGpu } from '../rhi/liquid-surface-gpu.mjs';
import { createLiquidSurfaceSpec } from '../engine/water/surface-field.mjs';

function mock() {
  const buffers = [], submissions = [], waits = [], pipelines = [];
  const device = {
    pushErrorScope() {}, async popErrorScope() { return null; },
    createBuffer(d) {
      const data = new ArrayBuffer(d.size), b = { ...d, destroyed: false, getMappedRange: () => data,
        unmap() {}, destroy() { this.destroyed = true; }, data };
      buffers.push(b); return b;
    },
    createBindGroupLayout: d => d, createPipelineLayout: d => d, createShaderModule: d => d,
    async createComputePipelineAsync(d) { pipelines.push(d.compute.entryPoint); return d; },
    createBindGroup: d => d,
    createCommandEncoder() {
      const operations = [];
      return { copyBufferToBuffer(...args) { operations.push(['copy', ...args]); },
        beginComputePass(d) { operations.push(['pass', d.label]); return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups(n) { operations.push(['dispatch', n]); }, dispatchWorkgroupsIndirect(buffer, offset) { operations.push(['indirect', buffer, offset]); }, end() {} }; },
        finish: () => operations };
    },
    queue: { submit(commands) { submissions.push(commands); }, onSubmittedWorkDone() { return new Promise(resolve => waits.push(resolve)); } },
  };
  return { device, buffers, submissions, waits, pipelines };
}
const specification = () => createLiquidSurfaceSpec({ min: [-.2, -.2, -.2], step: [.04, .04, .04], dimensions: [11, 11, 11], support: .08, particleVolume: .000512, bucketCount: 127 });

test('growth owns bounded capacity and copies GPU dispatch after fit/hash without readback', async () => {
  const m = mock(), spec = specification(), capacity = 32768;
  const owner = await createLiquidSurfaceGpu(m.device, 'shader', spec, { fitDomain: true, growDomain: true, nodeCapacity: capacity });
  owner.reconstruct({ size: 32, usage: 128 }, 2);
  const candidate = m.buffers.find(b => b.label === 'surface candidate');
  const indirect = m.buffers.find(b => b.label === 'surface dispatch');
  assert.equal(candidate.size, (capacity + 3) * 16);
  assert.equal(owner.field.size, (capacity + 8) * 16);
  assert.equal(indirect.usage, 8 | 256);
  const operations = m.submissions[0][0];
  const copyIndex = operations.findIndex(op => op[0] === 'copy' && op[1] === candidate);
  assert.deepEqual(operations[copyIndex], ['copy', candidate, 32, indirect, 0, 16]);
  assert.deepEqual(operations[copyIndex + 1], ['pass', 'surfaceReconstruct']);
  assert.deepEqual(operations[copyIndex + 2], ['indirect', indirect, 0]);
  assert.ok(operations.slice(0,copyIndex).some(op => op[0] === 'pass' && op[1] === 'surfaceBuildCells'));
  assert.deepEqual(operations.at(-1), ['dispatch', capacity / 64]);
  const disposing = owner.dispose(); await Promise.resolve(); m.waits.forEach(resolve => resolve()); await disposing;
  assert.ok(m.buffers.every(b => b.destroyed));
});

test('invalid growth contracts fail before GPU allocations', async () => {
  for (const options of [{ growDomain: true }, { fitDomain: true, growDomain: true, nodeCapacity: 8 },
    { fitDomain: true, growDomain: true, nodeCapacity: 1048577 }, { fitDomain: true, growDomain: 'yes' },
    { nodeCapacity: 32768 }, { fitDomain: true, growDomain: true, bufferUsage: { COPY_SRC: 4, COPY_DST: 8, STORAGE: 128, UNIFORM: 64 } }]) {
    const m = mock();
    await assert.rejects(createLiquidSurfaceGpu(m.device, 'shader', specification(), options), /growth|indirect/);
    assert.equal(m.buffers.length, 0);
  }
});

test('fitted surface preserves grid pitch, reserves scratch and orders GPU domain fit before hashing', async () => {
  const m = mock(), spec = specification();
  const owner = await createLiquidSurfaceGpu(m.device, 'shader', spec, { fitDomain: true });
  owner.reconstruct({ size: 32, usage: 128 }, 2);
  assert.deepEqual(m.pipelines, ['surfaceClearCells','surfaceFitDomain','surfaceBuildCells','surfaceReconstruct','surfacePublish']);
  const params = m.buffers.find(b => b.label === 'surface immutable parameters');
  assert.equal(new Float32Array(params.data)[18], 1);
  assert.deepEqual(Array.from(new Float32Array(params.data).slice(8,11)), spec.step);
  assert.equal(m.buffers.find(b => b.label === 'surface candidate').size, (spec.nodeCount+1)*16);
  const operations = m.submissions[0][0];
  assert.equal(operations.filter(op => op[0] === 'pass').length, 5);
  const disposing = owner.dispose(); await Promise.resolve(); m.waits.forEach(resolve => resolve()); await disposing;
});

test('surface owner schedules four phases from GPU particles without reading them back', async () => {
  const m = mock(), owner = await createLiquidSurfaceGpu(m.device, 'shader', specification());
  const external = { size: 32, usage: 128 };
  const first = owner.reconstruct(external, 2), second = owner.reconstruct(external, 1);
  assert.equal(first.field, second.field);
  assert.equal(second.revision, 2);
  assert.deepEqual(m.pipelines, ['surfaceClearCells', 'surfaceBuildCells', 'surfaceReconstruct', 'surfacePublish']);
  assert.equal(m.submissions.length, 2);
  assert.equal(m.submissions[0][0][0][0], 'copy');
  assert.equal(m.submissions[0][0].filter(op => op[0] === 'pass').length, 4);
  const uniforms = m.buffers.filter(b => b.size === 80);
  assert.equal(uniforms.length, 2);
  assert.equal(new Uint32Array(uniforms[0].data)[0], 2);
  assert.equal(new Uint32Array(uniforms[1].data)[0], 1);
  assert.equal(uniforms[0].destroyed, false);
  const disposing = owner.dispose();
  assert.equal(owner.dispose(), disposing);
  assert.throws(() => owner.reconstruct(external, 1), /disposed/);
  assert.equal(m.buffers.some(b => b.destroyed), false);
  await Promise.resolve();
  m.waits.forEach(resolve => resolve());
  await disposing;
  assert.ok(m.buffers.every(b => b.destroyed));
  assert.equal(external.destroyed, undefined);
});

test('surface owner rejects short/non-storage input before allocation or queue submit', async () => {
  const m = mock(), owner = await createLiquidSurfaceGpu(m.device, 'shader', specification());
  const allocations = m.buffers.length;
  assert.throws(() => owner.reconstruct({ size: 16, usage: 128 }, 2), /full GPU/);
  assert.throws(() => owner.reconstruct({ size: 32, usage: 4 }, 2), /full GPU/);
  assert.equal(m.buffers.length, allocations);
  assert.equal(m.submissions.length, 0);
  const disposing = owner.dispose(); await Promise.resolve(); m.waits.forEach(resolve => resolve()); await disposing;
});

test('surface pose binding is readonly and accepts only full nonaliased vessel states', async () => {
  const m = mock(), owner = await createLiquidSurfaceGpu(m.device, 'shader', specification());
  const input = { size: 48, usage: 128 }, vessel = { size: 48, usage: 128 };
  assert.throws(() => owner.reconstruct(input, 1, input), /aliases/);
  assert.throws(() => owner.reconstruct(input, 1, { size: 32, usage: 128 }), /vessel state/);
  owner.reconstruct(input, 1, vessel);
  const uniform = m.buffers.find(b => b.size === 80);
  assert.equal(new Float32Array(uniform.data)[17], 1);
  const disposing = owner.dispose(); await Promise.resolve(); m.waits.forEach(resolve => resolve()); await disposing;
});

test('surface rejects writable aliases and reports asynchronous validation errors', async () => {
  const m = mock(), owner = await createLiquidSurfaceGpu(m.device, 'shader', specification());
  assert.throws(() => owner.reconstruct(owner.field, 1), /aliases/);
  m.device.popErrorScope = async () => ({ message: 'wrong device' });
  const submitted = owner.reconstruct({ size: 16, usage: 128 }, 1);
  await Promise.resolve(); m.waits.forEach(resolve => resolve());
  await assert.rejects(submitted.completion, /wrong device/);
  const disposing = owner.dispose(); await Promise.resolve(); m.waits.forEach(resolve => resolve()); await disposing;
});

test('failed fence queries retain submitted uniforms until a later confirmed fence', async () => {
  const m = mock(), owner = await createLiquidSurfaceGpu(m.device, 'shader', specification());
  m.device.queue.onSubmittedWorkDone = () => { throw new Error('query failed'); };
  const submitted = owner.reconstruct({ size: 16, usage: 128 }, 1);
  await assert.rejects(submitted.completion, /query failed/);
  assert.equal(m.buffers.find(b => b.size === 80).destroyed, false);
  m.device.queue.onSubmittedWorkDone = async () => {};
  await owner.dispose();
  assert.ok(m.buffers.every(b => b.destroyed));
});

test('failed disposal query permits a later successful retry on a healthy device', async () => {
  const m = mock(), owner = await createLiquidSurfaceGpu(m.device, 'shader', specification());
  m.device.lost = new Promise(() => {});
  m.device.queue.onSubmittedWorkDone = () => { throw new Error('disposal query failed'); };
  await assert.rejects(owner.dispose(), /disposal query failed/);
  assert.equal(m.buffers.some(b => b.destroyed), false);
  m.device.queue.onSubmittedWorkDone = async () => {};
  await owner.dispose();
  assert.ok(m.buffers.every(b => b.destroyed));
});
