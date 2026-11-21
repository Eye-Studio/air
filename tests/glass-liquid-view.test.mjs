import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { packGlassViewCamera } from '../engine/game/glass-view-camera.mjs';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';

test('glass camera packs an orthonormal view and canonical dimensions', () => {
  const scene = createGlassLiquidScene();
  const p = packGlassViewCamera(scene, 4 / 3);
  assert.equal(p.length, 20);
  const basis = [p.slice(4, 7), p.slice(8, 11), p.slice(12, 15)];
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(Math.hypot(...basis[i]) - 1) < 1e-6);
    for (let j = i + 1; j < 3; j++) assert.ok(Math.abs(basis[i].reduce((s, x, k) => s + x * basis[j][k], 0)) < 1e-6);
  }
  assert.deepEqual(Array.from(p.slice(16)), Array.from(new Float32Array(scene.dimensions)));
  assert.throws(() => packGlassViewCamera(scene, 0));
});

function mockDevice({
  failPipeline = false,
  timestampQuery = false,
  failQuerySet = false,
  timestamps = [0n, 2_000_000n],
} = {}) {
  let scopes = 0, destroyed = 0, failFence = true;
  let loseDevice;
  let mapPending = null;
  let resolveMap;
  const lost = new Promise(resolve => { loseDevice = resolve; });
  const features = {
    has(name) { return timestampQuery && name === 'timestamp-query'; },
  };
  const passes = [];
  const resolves = [];
  const copies = [];
  const submits = [];
  let readbackBuffer = null;
  const device = {
    lost,
    features,
    pushErrorScope() { scopes++; },
    async popErrorScope() { scopes--; return null; },
    createBindGroupLayout: () => ({}), createShaderModule: () => ({}), createPipelineLayout: () => ({}),
    async createRenderPipelineAsync() { if (failPipeline) throw new Error('pipeline rejected'); return {}; },
    createBuffer(desc) {
      const buf = {
        label: desc?.label || '',
        mapped: false,
        destroy() { destroyed++; },
        async mapAsync() {
          if (mapPending) throw new Error('readback still mapped');
          mapPending = new Promise(resolve => { resolveMap = resolve; });
          await mapPending;
          buf.mapped = true;
        },
        getMappedRange() {
          const bytes = new ArrayBuffer(16);
          new BigUint64Array(bytes).set(timestamps);
          return bytes;
        },
        unmap() { buf.mapped = false; mapPending = null; },
      };
      if (desc?.label === 'glass view timestamp readback') readbackBuffer = buf;
      return buf;
    },
    createBindGroup: () => ({}),
    createQuerySet() {
      if (failQuerySet) throw new Error('queryset rejected');
      return { destroy() { destroyed++; } };
    },
    createCommandEncoder() {
      return {
        beginRenderPass(desc) {
          passes.push(desc);
          return { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} };
        },
        resolveQuerySet(...args) { resolves.push(args); },
        copyBufferToBuffer(...args) { copies.push(args); },
        finish() { return {}; },
      };
    },
    queue: {
      writeBuffer() {},
      submit(commands) { submits.push(commands); },
      getTimestampPeriod() { return 1; },
      async onSubmittedWorkDone() { if (failFence) throw new Error('uncertain fence'); },
    },
  };
  return {
    device,
    scopes: () => scopes,
    destroyed: () => destroyed,
    confirmFence() { failFence = false; },
    loseDevice,
    passes,
    resolves,
    copies,
    submits,
    releaseMap() { resolveMap?.(); mapPending = null; resolveMap = null; },
    readback: () => readbackBuffer,
  };
}

const camera = () => new Float32Array(20);

test('failed glass pipeline balances the validation scope', async () => {
  const m = mockDevice({ failPipeline: true });
  await assert.rejects(createGlassLiquidView(m.device, {}, '', 'rgba8unorm'), /pipeline rejected/);
  assert.equal(m.scopes(), 0);
});

test('glass view retains uniform after uncertain fence and allows retirement retry', async () => {
  const m = mockDevice();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm');
  await assert.rejects(view.dispose(), /uncertain fence/);
  assert.equal(m.destroyed(), 0);
  m.confirmFence();
  await view.dispose();
  assert.equal(m.destroyed(), 1);
  await view.dispose();
  assert.equal(m.destroyed(), 1);
  assert.throws(() => view.draw({}, camera()), /disposed/);
});

test('device loss releases glass camera after a rejected fence exactly once', async () => {
  const m = mockDevice();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm');
  await assert.rejects(view.dispose(), /uncertain fence/);
  assert.equal(m.destroyed(), 0);
  m.loseDevice({ reason: 'destroyed' });
  await m.device.lost;
  assert.equal(m.destroyed(), 1);
  m.confirmFence();
  await view.dispose();
  assert.equal(m.destroyed(), 1);
});

test('device loss without explicit disposal also retires camera and stops draws', async () => {
  const m = mockDevice();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm');
  m.loseDevice({ reason: 'unknown' });
  await m.device.lost;
  assert.equal(m.destroyed(), 1);
  assert.throws(() => view.draw({}, camera()), /disposed/);
  m.confirmFence();
  await view.dispose();
  assert.equal(m.destroyed(), 1);
});

test('ordinary draw returns completion that retires via onSubmittedWorkDone', async () => {
  const m = mockDevice();
  m.confirmFence();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm');
  assert.equal(view.profile, null);
  const { completion } = view.draw({}, camera());
  assert.equal(m.passes.length, 1);
  assert.equal(m.passes[0].timestampWrites, undefined);
  assert.equal(m.resolves.length, 0);
  await completion;
  assert.equal(m.submits.length, 1);
  m.device.queue.onSubmittedWorkDone = async () => { throw new Error('fence rejected'); };
  await assert.rejects(view.draw({}, camera()).completion, /fence rejected/);
  m.device.queue.onSubmittedWorkDone = async () => {};
  await view.dispose();
});

test('draw captures its fence synchronously before later submissions', async () => {
  const m = mockDevice(); m.confirmFence();
  const captures = [];
  m.device.queue.onSubmittedWorkDone = () => { captures.push(m.submits.length); return Promise.resolve(); };
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm');
  const draw = view.draw({}, camera());
  assert.deepEqual(captures, [1]);
  m.device.queue.submit([{}]); await draw.completion;
  assert.deepEqual(captures, [1]);
  await view.dispose();
});

test('profileGpu without timestamp-query stays unavailable and still draws', async () => {
  const m = mockDevice({ timestampQuery: false });
  m.confirmFence();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm', { profileGpu: true });
  assert.equal(view.profile, null);
  const { completion } = view.draw({}, camera());
  assert.equal(m.passes[0].timestampWrites, undefined);
  await completion;
  await view.dispose();
  assert.equal(m.destroyed(), 1);
});

test('single profiling slot skips measurement while pending then accepts valid readback', async () => {
  const m = mockDevice({ timestampQuery: true, timestamps: [1000n, 3_000_000n] });
  m.confirmFence();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm', { profileGpu: true });
  assert.deepEqual(view.profile, { samples: 0, lastGpuMs: null });
  const first = view.draw({}, camera());
  assert.ok(m.passes[0].timestampWrites);
  assert.equal(m.resolves.length, 1);
  assert.equal(m.copies.length, 1);
  const second = view.draw({}, camera());
  assert.equal(m.passes[1].timestampWrites, undefined);
  assert.equal(m.resolves.length, 1);
  await first.completion;
  await second.completion;
  assert.deepEqual(view.profile, { samples: 0, lastGpuMs: null });
  m.releaseMap();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await first.measurement, 2.999);
  assert.equal(second.measurement, null);
  assert.equal(view.profile.samples, 1);
  assert.equal(view.profile.lastGpuMs, 2.999);
  assert.equal(m.readback().mapped, false);
  await view.dispose();
  // uniform + queryset + resolve + readback
  assert.equal(m.destroyed(), 4);
});

test('dispose settles profiling before destroy and swallows profile failures', async () => {
  const m = mockDevice({ timestampQuery: true });
  m.confirmFence();
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm', { profileGpu: true });
  view.draw({}, camera());
  const disposal = view.dispose();
  assert.equal(m.destroyed(), 0);
  m.releaseMap();
  await disposal;
  assert.equal(m.destroyed(), 4);
});

test('failed profiling allocation cleans up and preserves uniform-less failure', async () => {
  const m = mockDevice({ timestampQuery: true, failQuerySet: true });
  await assert.rejects(
    createGlassLiquidView(m.device, {}, '', 'rgba8unorm', { profileGpu: true }),
    /queryset rejected/,
  );
  assert.equal(m.scopes(), 0);
  assert.equal(m.destroyed(), 1);
});

test('device loss retires profiling resources once after rejected dispose fence', async () => {
  const m = mockDevice({ timestampQuery: true });
  const view = await createGlassLiquidView(m.device, {}, '', 'rgba8unorm', { profileGpu: true });
  await assert.rejects(view.dispose(), /uncertain fence/);
  assert.equal(m.destroyed(), 0);
  m.loseDevice({ reason: 'destroyed' });
  await m.device.lost;
  assert.equal(m.destroyed(), 4);
  m.confirmFence();
  await view.dispose();
  assert.equal(m.destroyed(), 4);
});

test('analytic caps require joint status bytes and distinct component STORAGE', async () => {
  const layouts = [];
  const groups = [];
  const m = mockDevice();
  m.confirmFence();
  const originalLayout = m.device.createBindGroupLayout;
  const originalGroup = m.device.createBindGroup;
  m.device.createBindGroupLayout = desc => { layouts.push(desc); return originalLayout(desc); };
  m.device.createBindGroup = desc => { groups.push(desc); return originalGroup(desc); };
  const field = { size: 1024, usage: 128 };
  const status = { size: 32, usage: 128 };
  const components = { size: 8194 * 16, usage: 128 };
  const view = await createGlassLiquidView(m.device, field, '', 'rgba8unorm', {
    surfaceModel: 'sparse-geometric', status, components, analyticCaps: true,
  });
  assert.equal(layouts[0].entries.length, 4);
  assert.equal(layouts[0].entries[2].buffer.minBindingSize, 32);
  assert.equal(layouts[0].entries[3].buffer.minBindingSize, 8194 * 16);
  assert.equal(groups[0].entries[3].resource.buffer, components);
  await view.dispose();
  await assert.rejects(createGlassLiquidView(mockDevice().device, field, '', 'rgba8unorm', {
    surfaceModel: 'sparse-geometric', status: { size: 16, usage: 128 }, components, analyticCaps: true,
  }), /analytic glass view/);
  await assert.rejects(createGlassLiquidView(mockDevice().device, field, '', 'rgba8unorm', {
    surfaceModel: 'sparse-geometric', status, components: field, analyticCaps: true,
  }), /analytic glass view/);
  await assert.rejects(createGlassLiquidView(mockDevice().device, field, '', 'rgba8unorm', {
    surfaceModel: 'sparse-geometric', status, components, analyticCaps: false,
  }), /component buffer requires analytic caps mode/);
});
