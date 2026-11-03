import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { preparePointViewSource } from '../engine/terrain/point-view-qualification.mjs';
import { packPointViewPlanPacket, POINT_VIEW_PLAN_PACKET_MAGIC } from '../engine/terrain/point-view-plan-packet.mjs';
import { createPointSeedWriter } from '../rhi/point-seed-writer.mjs';
import { createPrimaryPointSeedResource } from '../rhi/primary-point-seed-resource.mjs';
import { createPointSeedWriterWGSL } from '../shaders/webgpu/point-seed-writer.mjs';
import { createPrimaryPlanetSeedWGSL, registerPrimaryPlanetSeed } from '../shaders/webgpu/primary-planet-seed.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const candidate = (rectangle, value) => {
  const directionBounds = [[-.1, .1], [-1, -.9], [-.1, .1]];
  return { rectangle, directionBounds, result: { status: 'continuous-ray-bundle-candidate',
    directionBounds, sourceHeight: [value, value + .1], tRange: [0, 123.1] } };
};

test('CPU codec: odd recursive partitions, outward rounding, empty cells and rejected gaps', () => {
  const plan = { maxDepth: 2, width: 7, height: 5, coveragePhases: [0, 1, 2, 3, 4], leaves: [
    candidate({ x0: 0, y0: 0, x1: 3, y1: 2 }, .1),
    candidate({ x0: 3, y0: 0, x1: 7, y1: 2 }, 1.1),
    candidate({ x0: 0, y0: 2, x1: 3, y1: 5 }, 2.1),
    { rectangle: { x0: 3, y0: 2, x1: 7, y1: 5 }, result: { status: 'fallback' } },
  ] };
  const packet = packPointViewPlanPacket(plan), view = new DataView(packet.data.buffer);
  assert.deepEqual([0, 4, 8, 12, 16].map(i => view.getUint32(i, true)), [POINT_VIEW_PLAN_PACKET_MAGIC, 4, 7, 5, 31]);
  assert.equal(packet.data.length, 32 + 16 * 48);
  // Replay the shader's integer midpoint walk, not floor(pixel * grid / extent).
  for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) {
    const cell = (pixel, extent) => {
      let lo = 0, hi = extent, index = 0;
      for (let level = 0; level < 2; level++) {
        const mid = Math.floor((lo + hi) / 2), right = pixel >= mid;
        index = index * 2 + Number(right);
        if (right) lo = mid; else hi = mid;
      }
      return index;
    };
    const offset = 32 + (cell(y, 5) * 4 + cell(x, 7)) * 48;
    const leaf = plan.leaves.find(({ rectangle: r }) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
    const active = leaf.result.status !== 'fallback';
    assert.equal(view.getFloat32(offset + 32, true), Number(active));
    if (active) {
      assert.ok(view.getFloat32(offset + 12, true) <= leaf.result.sourceHeight[0]);
      assert.ok(view.getFloat32(offset + 28, true) >= leaf.result.sourceHeight[1]);
      assert.ok(view.getFloat32(offset + 36, true) >= 123.1);
      for (let axis = 0; axis < 3; axis++) {
        assert.ok(view.getFloat32(offset + axis * 4, true) <= leaf.directionBounds[axis][0]);
        assert.ok(view.getFloat32(offset + 16 + axis * 4, true) >= leaf.directionBounds[axis][1]);
      }
    }
  }
  const tiny = packPointViewPlanPacket({ maxDepth: 4, coveragePhases: [0],
    leaves: [candidate({ x0: 0, y0: 0, x1: 1, y1: 1 }, .1)] });
  const tinyView = new DataView(tiny.data.buffer);
  assert.equal(Array.from({ length: 256 }, (_, i) => tinyView.getFloat32(32 + i * 48 + 32, true)).filter(Boolean).length, 1);
  assert.throws(() => packPointViewPlanPacket({ ...plan, leaves: plan.leaves.slice(1) }), /coverage gap/);
  assert.throws(() => packPointViewPlanPacket({ ...plan, leaves: [...plan.leaves, plan.leaves[0]] }), /overlap/);
});

test('synthetic CPU-only source uses existing main height-field ABI and owned preparation', () => {
  const samples = new Float32Array(17 * 17).fill(100);
  const field = createPointHeightField(new Uint8Array(samples.buffer), { width: 17, height: 17,
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855,
    units: 'metres', origin: [-.08, .08], step: [.01, -.01] }, { blendCells: 1 });
  const radius = 6371000;
  const frame = field.frame({ radius, bodyCenter: [0, 0, -radius], renderOrigin: [0, 0, 0] });
  const source = preparePointViewSource({ frame, samples: field.copySamples(), generation: 'synthetic-cpu-only' });
  const uniforms = new Float32Array(124);
  uniforms.set([7, 5], 0); uniforms.set([0, 0, 200, 20], 4);
  uniforms.set([0, 0, -radius, 200], 56);
  uniforms.set([0, 0, -1], 72); uniforms.set([1, 0, 0], 76); uniforms.set([0, 1, 0], 80);
  uniforms[89] = radius; uniforms[119] = -1;
  const prepared = source.prepareView({ frame, uniforms, plannerOptions: { maxLeaves: 16, coveragePhases: [0, 1, 2, 3, 4] } });
  const inputs = { generation: source.generation, frame, uniforms };
  assert.ok(source.matchesPrepared(prepared, inputs));
  assert.equal(source.packPrepared(prepared, inputs).width, 7);
  assert.equal(source.status().indexBuilds, 1);
  assert.equal(source.status().activeViews, 1);
  uniforms[4] = 1;
  assert.equal(source.packPrepared(prepared, inputs), null);
  prepared.close();
  assert.equal(source.status().activeViews, 0);
  source.close(); source.close();
  assert.throws(() => source.prepareView({ frame, uniforms }), /closed/);
});

function mockDevice() {
  const buffers = [], textures = [], writes = [], dispatches = [], layouts = [];
  let releaseFence;
  const fence = new Promise(resolve => { releaseFence = resolve; });
  const device = {
    limits: { maxTextureDimension2D: 8192, maxStorageBufferBindingSize: 128 * 1024 * 1024 },
    queue: { writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, data: data.slice() }); }, onSubmittedWorkDone: () => fence },
    createBindGroupLayout(descriptor) { layouts.push(descriptor); return descriptor; },
    createPipelineLayout: descriptor => descriptor,
    createShaderModule: descriptor => descriptor,
    createComputePipelineAsync: async descriptor => descriptor,
    createBindGroup: descriptor => descriptor,
    createBuffer(descriptor) { const buffer = { ...descriptor, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(buffer); return buffer; },
    createTexture(descriptor) {
      const texture = { ...descriptor, width: descriptor.size[0], height: descriptor.size[1], destroyed: 0,
        createView() { return { texture: this }; }, destroy() { this.destroyed++; } };
      textures.push(texture); return texture;
    },
  };
  const encoder = { beginComputePass() { return { setPipeline() {}, setBindGroup() {},
    dispatchWorkgroups(...args) { dispatches.push(args); }, end() {} }; } };
  return { device, encoder, buffers, textures, writes, dispatches, layouts, releaseFence };
}

test('mock writer owns slots, clears stale plans, enforces encoder/view contracts and fences disposal', async () => {
  const m = mockDevice();
  const writer = await createPointSeedWriter(m.device, { code: 'mock-only', maxViews: 2 });
  const target = m.device.createTexture({ size: [7, 5], format: 'rgba32float', usage: 8 });
  const uniformBuffer = { size: 496, usage: 64 }, reliefBuffer = { size: 64, usage: 128 };
  const args = { encoder: m.encoder, target, width: 7, height: 5, uniformBuffer, reliefBuffer };
  assert.throws(() => writer.encodeView(args), /encoder mismatch/);
  writer.beginFrame(m.encoder);
  assert.throws(() => writer.beginFrame(m.encoder), /idle/);
  assert.throws(() => writer.dispose(), /idle/);
  assert.throws(() => writer.encodeView({ ...args, uniformBuffer: { size: 400, usage: 64 } }), /source buffers/);
  const packet = packPointViewPlanPacket({ maxDepth: 0, coveragePhases: [0], leaves: [candidate({ x0: 0, y0: 0, x1: 7, y1: 5 }, .1)] });
  assert.equal(writer.encodeView({ ...args, source: { packPrepared: () => packet } }).planMatched, true);
  assert.equal(writer.encodeView(args).planMatched, false);
  assert.notEqual(m.writes[0].buffer, m.writes[1].buffer);
  assert.deepEqual(m.writes[1].data, new Uint8Array(80));
  assert.deepEqual(m.dispatches, [[1, 1], [1, 1]]);
  assert.throws(() => writer.encodeView(args), /view budget/);
  assert.throws(() => writer.finishFrame({}), /frame mismatch/);
  writer.finishFrame(m.encoder);
  writer.beginFrame(m.encoder); writer.encodeView(args); writer.finishFrame(m.encoder);
  assert.equal(m.writes[2].buffer, m.writes[0].buffer);
  assert.deepEqual(m.writes[2].data, new Uint8Array(80));
  const disposal = writer.dispose();
  assert.equal(writer.dispose(), disposal);
  assert.ok(m.buffers.every(buffer => buffer.destroyed === 0));
  assert.throws(() => writer.beginFrame(m.encoder), /closed/);
  m.releaseFence(); await disposal;
  assert.ok(m.buffers.every(buffer => buffer.destroyed === 1));
  assert.equal(target.destroyed, 0);
  assert.equal(m.layouts[0].entries[0].buffer.minBindingSize, 496);
  assert.equal(m.layouts[1].entries[0].storageTexture.format, 'rgba32float');
});

test('mock writer abort and allocation failure do not leak owned buffers', async () => {
  const m = mockDevice(), controller = new AbortController();
  m.device.createComputePipelineAsync = async () => { controller.abort(); return {}; };
  await assert.rejects(createPointSeedWriter(m.device, { code: 'mock-only', signal: controller.signal }), /aborted/);
  assert.equal(m.buffers.length, 0);
  const n = mockDevice(), allocate = n.device.createBuffer;
  n.device.createBuffer = descriptor => { if (n.buffers.length === 1) throw Error('allocation witness'); return allocate(descriptor); };
  await assert.rejects(createPointSeedWriter(n.device, { code: 'mock-only', maxViews: 2 }), /allocation witness/);
  assert.equal(n.buffers[0].destroyed, 1);
});

test('mock cache branch forwards explicit groups, bypasses compilation and guards aborted initialization', async () => {
  const m = mockDevice(), controller = new AbortController();
  for (const name of ['createShaderModule', 'createComputePipelineAsync', 'createPipelineLayout']) {
    m.device[name] = () => assert.fail('writer must not call ' + name + ' with a pipeline cache');
  }
  const cachedPipeline = {}, calls = [];
  const pipelineCache = { async getCompute(device, options) {
    assert.equal(device, m.device); options.assertOpen(); calls.push(options); return cachedPipeline;
  } };
  // Exercise the resource-to-writer forwarding, not just the leaf API.
  const resource = await createPrimaryPointSeedResource(m.device, { layout: {}, code: 'mock-cached-code',
    signal: controller.signal, pipelineCache });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].code, 'mock-cached-code');
  assert.equal(calls[0].entryPoint, 'pointSeedMain');
  assert.deepEqual(calls[0].bindGroups, [
    { entries: [
      { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 496 } },
      { binding: 18, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 64 } },
    ] },
    { entries: [
      { binding: 0, visibility: 4, storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '2d' } },
      { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 80 } },
    ] },
  ]);
  assert.deepEqual(calls[0].bindGroups, m.layouts);
  let encodedPipeline;
  m.encoder.beginComputePass = () => ({ setPipeline(value) { encodedPipeline = value; },
    setBindGroup() {}, dispatchWorkgroups() {}, end() {} });
  resource.beginFrame(m.encoder);
  resource.encodeView({ encoder: m.encoder, viewport: { x: 0, y: 0, width: 7, height: 5 },
    targetWidth: 7, targetHeight: 5, uniformBuffer: { size: 496, usage: 64 }, reliefBuffer: { size: 64, usage: 128 } });
  resource.finishFrame(m.encoder);
  assert.equal(encodedPipeline, cachedPipeline);
  const disposal = resource.dispose();
  assert.ok(m.buffers.every(buffer => buffer.destroyed === 0));
  m.releaseFence(); await disposal;
  assert.ok(m.buffers.every(buffer => buffer.destroyed === 1));
  controller.abort();
  assert.throws(() => calls[0].assertOpen(), /aborted/);
  await assert.rejects(createPointSeedWriter(m.device, { code: 'mock-cached-code', signal: controller.signal, pipelineCache }), /aborted/);
  assert.equal(calls.length, 1);

  for (const checkInsideCache of [true, false]) {
    const n = mockDevice(), abort = new AbortController();
    n.device.createShaderModule = n.device.createComputePipelineAsync = () => assert.fail('unexpected direct compilation');
    await assert.rejects(createPointSeedWriter(n.device, { code: 'mock-cached-code', signal: abort.signal,
      pipelineCache: { async getCompute(device, options) {
        assert.equal(device, n.device); abort.abort();
        if (checkInsideCache) options.assertOpen();
        return cachedPipeline;
      } },
    }), /aborted/);
    assert.equal(n.buffers.length, 0);
  }
});

test('mock resource token mismatch stays unknown; resize and disposal retire owned targets', async () => {
  const m = mockDevice();
  const resource = await createPrimaryPointSeedResource(m.device, { layout: {}, code: 'mock-only' });
  const token = {}; resource.setSource(token);
  const encode = (width, height) => resource.encodeView({ encoder: m.encoder, token: {},
    viewport: { x: 0, y: 0, width, height }, targetWidth: width, targetHeight: height,
    uniformBuffer: { size: 496, usage: 64 }, reliefBuffer: { size: 64, usage: 128 } });
  resource.beginFrame(m.encoder);
  assert.equal(encode(7, 5).admitted, false);
  assert.throws(() => resource.setSource({}), /idle/);
  assert.throws(() => encode(9, 7), /resize/);
  resource.finishFrame(m.encoder);
  resource.beginFrame(m.encoder); encode(9, 7); resource.finishFrame(m.encoder);
  const disposal = resource.dispose();
  assert.equal(resource.dispose(), disposal);
  assert.ok(m.textures.every(texture => texture.destroyed === 0));
  m.releaseFence(); await disposal;
  assert.ok(m.textures.every(texture => texture.destroyed === 1));
});

// Execute actual main factories in a VM; no archived/research fixtures or GPU.
const context = vm.createContext({ window: {} });
for (const path of ['shaders/webgpu/global-relief.js', 'shaders/webgpu/ray-header.js', 'shaders/webgpu/ray-pro-gbuffer.js']) {
  vm.runInContext(read(path), context, { filename: path });
}
const factories = context.window.EngineShaderChunks.webgpuRay;
const writerSource = createPointSeedWriterWGSL({
  pointFieldWGSL: factories.createPointHeightFieldWGSL('globalRelief'),
  globalReliefWGSL: factories.createGlobalReliefWGSL(),
  cameraWGSL: factories.createRayProGBufferCommonWGSL(),
  coverageWGSL: factories.createCoverageSamplePatternWGSL(),
});
const { ray, manifest, window: host } = await loadRayTransport('direct');
registerPrimaryPlanetSeed(host);
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false };
const traceSource = manifest.buildRayPassWGSL(ray, 'trace', params);
const seededSource = createPrimaryPlanetSeedWGSL(traceSource);

test('actual main canonical factory assembly preserves fallback and only replaces the primary query', () => {
  assert.ok(writerSource.length < 65536);
  assert.match(writerSource, /@group\(0\) @binding\(2\) var<uniform> settings: array<vec4f,31>/);
  assert.match(writerSource, /coverageSampleFramebufferOffset\(settings\[26\]\.w\)/);
  assert.doesNotMatch(writerSource, /\bu\./);
  assert.match(writerSource, /texture_storage_2d<rgba32float,write>/);
  assert.match(writerSource, /if\(!all\(rd>=cell.lower.xyz\)/);
  assert.match(seededSource, /@group\(2\) @binding\(0\) var primaryPlanetSeedTexture/);
  assert.match(seededSource, /let hit = tracePrimarySceneResult\(camPos, rd, 0.0, primaryPlanetSeedBodyHit/);
  assert.ok(seededSource.includes('return intersectGravityBodyHit(ro, rd);'));
  assert.ok(seededSource.includes('let globalNormal = globalReliefNormal(ro + rd * sphereT);'));
  assert.throws(() => createPrimaryPlanetSeedWGSL(seededSource), /collision/);
  assert.throws(() => createPrimaryPlanetSeedWGSL(traceSource + '\n@group(2) @binding(9) var collision: texture_2d<f32>;'), /layout/);
  const single = manifest.buildRayPassWGSL(ray, 'trace', { ...params, reliefSourceCapability: 'single-point-v3' });
  assert.match(createPrimaryPlanetSeedWGSL(single), /primaryPlanetSeedBodyHit/);
});

const traceVariants = ['full', 'overview-v1', 'single-point-v3', 'point-pair-v3-v4', 'single-point-v3+fusion']
  .flatMap(name => [true, false].map(pruneStageFunctions => ({
  name: name + (pruneStageFunctions ? '/pruned' : '/unpruned'),
  params: { ...params, reliefSourceCapability: name.split('+')[0],
    pointSampleFusion: name.endsWith('+fusion'), pruneStageFunctions },
})));

test('manifest explicit seed flag false equals omitted across every relief capability and fusion', () => {
  for (const variant of traceVariants) {
    const omitted = manifest.buildRayPassWGSL(ray, 'trace', variant.params);
    const disabled = manifest.buildRayPassWGSL(ray, 'trace', { ...variant.params, primaryPointSeed: false });
    assert.equal(disabled, omitted, variant.name);
    assert.doesNotMatch(disabled, /primaryPlanetSeed/);
  }
});

test('manifest seed flag on composes with full/overview/single/pair relief and eligible fusion', () => {
  for (const variant of traceVariants) {
    const source = manifest.buildRayPassWGSL(ray, 'trace', { ...variant.params, primaryPointSeed: true });
    assert.match(source, /@group\(2\) @binding\(0\) var primaryPlanetSeedTexture/, variant.name);
    assert.match(source, /let hit = tracePrimarySceneResult\(camPos, rd, 0.0, primaryPlanetSeedBodyHit/, variant.name);
    assert.match(source, /return intersectGravityBodyHit\(ro, rd\);/, variant.name);
    assert.match(source, /let globalNormal = globalReliefNormal\(ro \+ rd \* sphereT\);/, variant.name);
  }
});

test('manifest rejects seed on non-Trace/no-relief/no-world and missing adapter', () => {
  for (const passId of Object.keys(manifest.PASSES).filter(id => id !== 'trace')) {
    assert.throws(() => manifest.buildRayPassWGSL(ray, passId, { ...params, primaryPointSeed: true }),
      /Primary point seed requires world-relief Trace/, passId);
  }
  for (const extra of [{ globalRelief: false }, { globalRelief: undefined }, { worldGeometry: false }, { worldGeometry: undefined }]) {
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, ...extra, primaryPointSeed: true }),
      /Primary point seed requires world-relief Trace/);
  }
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, primaryPointSeed: 1 }), /Primary point seed flag/);
  const adapter = host.EnginePrimaryPlanetSeed;
  try {
    delete host.EnginePrimaryPlanetSeed;
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, primaryPointSeed: true }), /generator missing/);
    assert.equal(manifest.buildRayPassWGSL(ray, 'trace', { ...params, primaryPointSeed: false }), traceSource);
  } finally { host.EnginePrimaryPlanetSeed = adapter; }
});

const validatorFallback = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(validatorFallback) ? validatorFallback : null);
test('Naga validates actual-main writer and all manifest seed variants (not GPU validation)',
  { skip: !validator }, t => {
    const sources = [['writer', writerSource], ['direct-transform', seededSource],
      ...traceVariants.map(variant => [variant.name,
        manifest.buildRayPassWGSL(ray, 'trace', { ...variant.params, primaryPointSeed: true })])];
    for (const [name, source] of sources) {
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, name + ': ' + result.stdout + result.stderr);
    }
    t.diagnostic(`Naga validated ${sources.length} WGSL modules; no GPU execution`);
  });
