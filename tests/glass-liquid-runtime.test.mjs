import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';

function gpuMock() {
  const buffers = [], passes = [], submits = [], writes = [];
  const device = {
    pushErrorScope() {}, async popErrorScope() { return null; },
    createBuffer(d) { const data = new ArrayBuffer(d.size); const b = { ...d, data, destroyed: false, getMappedRange: () => data, unmap() {}, destroy() { this.destroyed = true; } }; buffers.push(b); return b; },
    createBindGroupLayout: d => d, createPipelineLayout: d => d, createShaderModule: d => d,
    async createComputePipelineAsync(d) { return { entryPoint: d.compute.entryPoint }; }, createBindGroup: d => d,
    createCommandEncoder() {
      const operations = [];
      return { copyBufferToBuffer(...args) { operations.push({ copy: args }); },
        beginComputePass(d) {
          const pass = { label: d.label }; passes.push(pass); operations.push(pass);
          return { setPipeline(p) { pass.pipeline = p; }, setBindGroup(_, group) { pass.group = group; }, dispatchWorkgroups(n) { pass.groups = n; }, end() {} };
        }, finish: () => operations };
    },
    queue: { submit(commands) { submits.push(commands); }, async onSubmittedWorkDone() {}, writeBuffer(...args) { writes.push(args); } },
  };
  return { device, buffers, passes, submits, writes };
}
const sources = Object.fromEntries(['contact', 'motion', 'density', 'frame', 'root', 'surface'].map(k => [k, `// mock ${k}`]));

test('authored glass scene retains millimeter data at astronomical world origins', () => {
  const local = createGlassLiquidScene(), distant = createGlassLiquidScene({ origin: { x: 1e12, y: -1e12, z: 1e12 } });
  assert.deepEqual(local.positions, distant.positions);
  assert.deepEqual(local.initialMotion, distant.initialMotion);
  assert.equal(local.count, 483);
  assert.equal(local.surface.nodeCount, 29791);
  assert.notDeepEqual(local.origin, distant.origin);
  for (let i = 0; i < local.count; i++) for (let k = 0; k < 3; k++) {
    const p = local.positions[i * 4 + k];
    assert.ok(p - local.surface.support >= local.surface.min[k] && p + local.surface.support <= local.surface.max[k]);
  }
});

test('glass runtime queues root simulation before coherent surface using the same live GPU endpoints', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene();
  const runtime = await createGlassLiquidRuntime(mock.device, scene, sources);
  await runtime.initialized;
  assert.equal(mock.submits.length, 1);
  const frame = runtime.submitFrame([scene.initialMotion]);
  assert.equal(mock.submits.length, 3);
  assert.equal(mock.submits[1][0].at(-1).pipeline.entryPoint, 'publishRoot');
  const surfacePass = mock.submits[2][0].at(-1);
  assert.equal(surfacePass.pipeline.entryPoint, 'surfacePublish');
  assert.equal(surfacePass.group.entries[1].resource.buffer, frame.simulation.positions);
  assert.equal(surfacePass.group.entries[8].resource.buffer, frame.simulation.vessel);
  assert.equal(surfacePass.group.entries[8].resource.buffer.size, 48);
  const params = surfacePass.group.entries[0].resource.buffer;
  assert.equal(new Float32Array(params.data)[17], 1);
  assert.equal(new Float32Array(params.data)[18], 1);
  assert.ok(mock.submits[2][0].some(pass => pass.pipeline?.entryPoint === 'surfaceFitDomain'));
  assert.equal(runtime.renderData.field, frame.render.field);
  assert.equal(runtime.renderData.poseHeaderVec4, 4);
  assert.equal(mock.writes.length, 3); // Initial seed only, no normal particle readback/upload.
  const changedRadius = scene.initialMotion.slice(); changedRadius[4] *= .8;
  assert.throws(() => runtime.submitFrame([changedRadius]), /dimensions differ/);
  assert.equal(mock.submits.length, 3);
  await frame.render.completion;
  await runtime.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
  assert.throws(() => runtime.submitFrame([scene.initialMotion]), /disposed/);
});

test('asynchronous disposal fence rejection retains both owners and permits safe retry', async () => {
  const mock = gpuMock(), scene = createGlassLiquidScene();
  const runtime = await createGlassLiquidRuntime(mock.device, scene, sources);
  await runtime.initialized;
  const frame = runtime.submitFrame([scene.initialMotion]); await frame.render.completion;
  mock.device.queue.onSubmittedWorkDone = async () => { throw new Error('async fence rejected'); };
  await assert.rejects(runtime.dispose(), /async fence rejected/);
  const persistent = mock.buffers.filter(b => !b.mappedAtCreation);
  assert.ok(persistent.every(b => !b.destroyed));
  mock.device.queue.onSubmittedWorkDone = async () => {};
  await runtime.dispose();
  assert.ok(mock.buffers.every(b => b.destroyed));
});

test('glass runtime rejects missing shader roots before allocating GPU state', async () => {
  const mock = gpuMock();
  await assert.rejects(createGlassLiquidRuntime(mock.device, createGlassLiquidScene(), { ...sources, root: null }), /root/);
  assert.equal(mock.buffers.length, 0);
  const sparse = { ...createGlassLiquidScene(), dimensions: new Array(4) };
  await assert.rejects(createGlassLiquidRuntime(mock.device, sparse, sources), /dimensions/);
  assert.equal(mock.buffers.length, 0);
});
