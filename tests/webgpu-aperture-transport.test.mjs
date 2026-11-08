import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';

globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2, COPY_DST: 4 };
globalThis.GPUTextureUsage = { STORAGE_BINDING: 1, TEXTURE_BINDING: 2 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const h = withApertureLensState(await loadRayTransport('glass'));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
  cloudTransport: false, lineLighting: false };
const offFeatures = { reflections: false, glossy: false };
const tick = () => new Promise(resolve => setImmediate(resolve));

function fake() {
  const calls = [], buffers = [], pipelines = []; let pause = false, release, lose;
  const device = { lost: new Promise(resolve => { lose = resolve; }), limits: { maxStorageBufferBindingSize: 128 * 1024 ** 2 },
    queue: { writeBuffer() { calls.push('write'); }, onSubmittedWorkDone: async () => { calls.push('fence'); } },
    createBuffer(d) { calls.push('buffer'); const b = { ...d, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(b); return b; },
    createBindGroupLayout(d) { calls.push('layout'); return d; }, createPipelineLayout(d) { calls.push('pipelineLayout'); return d; },
    createShaderModule(d) { calls.push('module'); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    async createComputePipelineAsync(d) {
      calls.push('pipeline'); pipelines.push(d);
      if (pause) { pause = false; await new Promise(resolve => { release = resolve; }); }
      return d;
    },
    createBindGroup(d) { calls.push('group'); return d; },
  };
  const encoder = () => ({ passes: [], beginComputePass() {
    const pass = { groups: [], dispatches: [], ended: false, setPipeline(p) { this.pipeline = p; },
      setBindGroup(index, group) { this.groups[index] = group; }, dispatchWorkgroups(...dimensions) {
        this.dimensions = dimensions; this.dispatches.push({ dimensions, groups: [...this.groups] });
      },
      end() { this.ended = true; } }; this.passes.push(pass); return pass;
  } });
  const texture = (format, width = 96, height = 64, usage = GPUTextureUsage.STORAGE_BINDING) =>
    ({ format, width, height, usage, createView() { return { texture: this }; } });
  const resources = () => ({ sceneGroup: { borrowed: true }, primary: [texture('rgba32float'), ...[1, 2, 3].map(() => texture('rgba16float'))],
    colors: { lit: texture('rgba16float'), scratch: texture('rgba16float'), temp: texture('rgba16float') },
    demand: texture('r32uint', 12, 8, GPUTextureUsage.TEXTURE_BINDING),
    sequenceBuffer: { size: 16, usage: GPUBufferUsage.UNIFORM, words: [0, 4, 0, 1] },
    tileBuffer: { size: 16, usage: GPUBufferUsage.UNIFORM, words: [8, 8, 13, 9] },
    tile: [8, 8, 13, 9], primaryOwner: 'ray-aperture', lateRaster: false });
  return { device, calls, buffers, pipelines, encoder, resources, pause: () => { pause = true; },
    release: () => release(), lose: () => lose({ reason: 'destroyed' }) };
}
const make = (f, options = {}) => createWebGPUApertureTransport({ device: f.device, h, params,
  features: offFeatures, sceneLayout: { borrowed: true }, capacity: [16, 16], ...options });

test('Off creates no GPU objects; enabled preparation is cached and uses capacity not full-view records', async () => {
  const f = fake(), owner = make(f);
  assert.equal(await owner.prepare(), false); assert.deepEqual(f.calls, []);
  assert.throws(() => owner.encodeSample({}), /not requested and ready/);
  assert.equal(await owner.prepare({ enabled: true }), true);
  assert.equal(owner.getStatus().recordBytes, 16 * 16 * 16); assert.equal(f.buffers.length, 1);
  assert.equal(f.buffers[0].size, 4096);
  const count = f.pipelines.length, times = owner.getStatus().stages.map(s => s.milliseconds);
  assert.equal(await owner.prepare({ enabled: false }), false);
  assert.equal(await owner.prepare({ enabled: true }), true); assert.equal(f.pipelines.length, count);
  assert.deepEqual(owner.getStatus().stages.map(s => s.milliseconds), times);
  await owner.dispose(); assert.equal(owner.getStatus().recordBytes, 0); assert.equal(f.buffers[0].destroyed, 1);
});

test('feature graph prunes unwanted roles and selects proper output without implicit unsupported effects', () => {
  for (const [features, roles, output] of [[offFeatures, ['direct'], 'scratch'],
    [{ reflections: false, glossy: true }, ['direct'], 'scratch'],
    [{ reflections: true, glossy: false }, ['direct', 'specular'], 'temp'],
    [{ reflections: true, glossy: true }, ['direct', 'specular', 'glossy'], 'scratch']]) {
    const graph = createApertureTransportGraph({ h, params, features });
    assert.deepEqual(graph.roles.map(r => r.id), roles); assert.equal(graph.output, output);
    assert.equal(graph.base !== null, !features.reflections);
    assert.equal(graph.ordinaryAccepted, false);
  }
  for (const patch of [{ worldGeometry: true }, { primaryWater: true }, { cloudTransport: true }, { lineLighting: undefined }, { lineLighting: 1 }])
    assert.throws(() => createApertureTransportGraph({ h, params: { ...params, ...patch }, features: offFeatures }));
  for (const features of [{}, { reflections: 1, glossy: false }, { ...offFeatures, path: true }])
    assert.throws(() => createApertureTransportGraph({ h, params, features }));
});

test('encode borrows packet identity without uploads/buffer allocations; preserves all six Glossy lanes', async () => {
  const f = fake(), owner = make(f, { features: { reflections: true, glossy: true } });
  await owner.prepare({ enabled: true });
  assert.equal(owner.getStatus().recordBytes, (16 + 384 + 1120) * 16 * 16);
  const e = f.encoder(), r = f.resources(), before = JSON.stringify([r.sequenceBuffer.words, r.tileBuffer.words]);
  const allocated = f.buffers.length;
  assert.equal(owner.encodeSample({ ...r, encoder: e }), r.colors.scratch);
  assert.equal(f.buffers.length, allocated); assert.equal(f.calls.includes('write'), false);
  assert.equal(JSON.stringify([r.sequenceBuffer.words, r.tileBuffer.words]), before);
  for (const pass of e.passes) {
    assert.ok(pass.ended); assert.deepEqual(pass.dimensions.slice(0, 2), [2, 2]);
    const groups = pass.groups;
    if (pass.pipeline.compute.entryPoint === 'apertureVisibilityMain') {
      assert.equal(groups[2].entries[0].resource.buffer, r.sequenceBuffer);
      assert.equal(groups[3].entries[0].resource.buffer, r.tileBuffer);
    } else {
      assert.equal(groups[3].entries[0].resource.buffer, r.sequenceBuffer);
      assert.equal(groups[2].entries[1].resource.buffer, r.tileBuffer);
    }
  }
  assert.equal(e.passes.find(p => p.pipeline.compute.module.label === 'glossy:glossy-lighting.wgsl').dimensions[2], 6);
  assert.equal(e.passes.find(p => p.pipeline.compute.module.label === 'glossy:glossy-rays.wgsl').dimensions[2], 5);
  const centered = f.encoder(); owner.encodeSample({ ...r, encoder: centered, center: true });
  assert.equal(centered.passes[0].pipeline.compute.module.label, 'center');
  assert.equal(e.passes[0].pipeline.compute.module.label, 'primary');
  await owner.dispose();
});

test('invalid ownership/targets/shape/packets fail before encoding any pass', async () => {
  const f = fake(), owner = make(f); await owner.prepare({ enabled: true });
  const mutations = [r => { r.primaryOwner = 'raster'; }, r => { delete r.lateRaster; }, r => { r.lateRaster = true; },
    r => { r.tile = [-1, 0, 1, 1]; }, r => { r.tile = [0, 0, 17, 1]; }, r => { r.tile = [95, 0, 2, 1]; },
    r => { r.tile = [0, 0, 1, 0]; }, r => { r.primary[1] = r.primary[2]; },
    r => { r.colors.lit = r.colors.temp; }, r => { r.primary[0].format = 'rgba16float'; },
    r => { r.colors.scratch.width = 95; }, r => { r.colors.temp.usage = 0; },
    r => { r.demand.width = 1; }, r => { r.demand.format = 'rgba32uint'; },
    r => { r.sequenceBuffer.size = 15; }, r => { r.tileBuffer.usage = 0; }];
  for (const change of mutations) {
    const r = f.resources(), e = f.encoder(); change(r);
    assert.throws(() => owner.encodeSample({ ...r, encoder: e })); assert.equal(e.passes.length, 0);
  }
  // Buffer labels/payload copies are intentionally not attestation. Immutable
  // borrowed contents and their agreement with `tile` are the caller's contract.
  const r = f.resources(); delete r.sequenceBuffer.words; delete r.tileBuffer.words;
  owner.encodeSample({ ...r, encoder: f.encoder() }); await owner.dispose();
});

test('memory rejection occurs before GPU allocation and cannot be bypassed by prepare retry', async () => {
  const f = fake(), owner = make(f, { maxRecordBytes: 4095 });
  await assert.rejects(async () => owner.prepare({ enabled: true }), /memory budget/);
  assert.deepEqual(f.calls, []);
  await assert.rejects(async () => owner.prepare({ enabled: true }), /memory budget/);
  assert.deepEqual(f.calls, []); await owner.dispose();
});

test('sparse capacity must reject before initialization', () => {
  const f = fake(); assert.throws(() => make(f, { capacity: [, 16] }), /budget|capacity/);
  assert.deepEqual(f.calls, []);
});

test('sparse tile must reject before allocations or dispatch', async () => {
  const f = fake();
  const owner = make(f); await owner.prepare({ enabled: true });
  const r = f.resources(), e = f.encoder(); r.tile = [0, 0, , 9];
  assert.throws(() => owner.encodeSample({ ...r, encoder: e }), /tile/i); assert.equal(e.passes.length, 0);
  await owner.dispose();
});

test('Off cancellation stops queued compilation; reentry can resume without stale ready status', async () => {
  const f = fake(); let release;
  const owner = make(f, { admitCompile: work => new Promise(resolve => { release = async () => { await work(); resolve(); }; }) });
  const pending = owner.prepare({ enabled: true }); await tick();
  assert.equal(await owner.prepare({ enabled: false }), false); await release(); assert.equal(await pending, false);
  assert.equal(owner.getStatus().ready, false); assert.equal(f.pipelines.length, 0); assert.equal(f.buffers.length, 0);
  await owner.dispose();
});

test('dispose does not wait for unused compilation and late completion never publishes resources/readiness', async () => {
  const f = fake(); f.pause(); const owner = make(f), pending = owner.prepare({ enabled: true }); await tick();
  assert.equal(f.pipelines.length, 1); await owner.dispose(); assert.equal(owner.getStatus().closed, true);
  f.release(); assert.equal(await pending, false); assert.equal(owner.getStatus().ready, false);
  assert.equal(owner.getStatus().recordBytes, 0); assert.equal(f.buffers.length, 0);
  assert.throws(() => owner.encodeSample({}), /disposed/);
});

function batch(f, tiles = [[0, 0, 3, 5], [3, 0, 3, 5], [0, 5, 3, 5], [3, 5, 2, 4]]) {
  return tiles.map(tile => ({ tile, tileBuffer: { size: 16, usage: GPUBufferUsage.UNIFORM, words: [...tile] } }));
}

test('four-tile stage frontier uses aligned disjoint per-role record slots and one pass per stage', async () => {
  const f = fake(); f.device.limits.minStorageBufferOffsetAlignment = 512;
  const capacity = [3, 5], features = { reflections: true, glossy: true };
  const sizes = { direct: 16 * 15, specular: 384 * 15, glossy: 1120 * 15 };
  const strides = Object.fromEntries(Object.entries(sizes).map(([role, size]) => [role, Math.ceil(size / 512) * 512]));
  const needed = Object.values(strides).reduce((a, b) => a + b, 0) * 4;
  const owner = make(f, { capacity, maxTiles: 4, features, maxRecordBytes: needed });
  await owner.prepare({ enabled: true }); assert.equal(owner.getStatus().recordBytes, needed);
  assert.equal(f.buffers.length, 3);
  for (const [role, stride] of Object.entries(strides))
    assert.equal(f.buffers.find(b => b.label === `optical-${role}-tile-records`).size, stride * 4);
  const e = f.encoder(), r = f.resources(), tiles = batch(f), before = JSON.stringify(tiles);
  const allocated = f.buffers.length;
  owner.encodeBatchSample({ ...r, encoder: e, tiles });
  assert.equal(e.passes.length, 16, 'One primary + five stages each for Direct/Specular/Glossy, not 64 tile passes');
  assert.equal(f.buffers.length, allocated); assert.equal(f.calls.includes('write'), false);
  assert.equal(JSON.stringify(tiles), before);
  const expectedZ = { direct: [1, 1, 1, 1, 1], specular: [1, 1, 1, 1, 1], glossy: [1, 1, 5, 6, 1] };
  const stagesSeen = { direct: 0, specular: 0, glossy: 0 };
  for (const pass of e.passes) {
    assert.ok(pass.ended); assert.equal(pass.dispatches.length, 4);
    const role = pass.pipeline.compute.module.label.split(':')[0];
    const primary = role === 'primary';
    const z = primary ? 1 : expectedZ[role][stagesSeen[role]++];
    const spans = [];
    for (const [slot, dispatch] of pass.dispatches.entries()) {
      assert.deepEqual(dispatch.dimensions, [1, 1, z]);
      const g = dispatch.groups;
      if (primary) {
        assert.equal(g[2].entries[0].resource.buffer, r.sequenceBuffer);
        assert.equal(g[3].entries[0].resource.buffer, tiles[slot].tileBuffer);
      } else {
        assert.equal(g[3].entries[0].resource.buffer, r.sequenceBuffer);
        assert.equal(g[2].entries[1].resource.buffer, tiles[slot].tileBuffer);
        const slice = g[2].entries[0].resource;
        assert.equal(slice.buffer, f.buffers.find(b => b.label === `optical-${role}-tile-records`));
        assert.equal(slice.offset, slot * strides[role]); assert.equal(slice.offset % 512, 0);
        assert.equal(slice.size, sizes[role]); assert.ok(slice.offset + slice.size <= slice.buffer.size);
        spans.push([slice.offset, slice.offset + slice.size]);
      }
    }
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i - 1][1] <= spans[i][0]);
  }
  assert.deepEqual(stagesSeen, { direct: 5, specular: 5, glossy: 5 });
  await owner.dispose(); f.buffers.forEach(b => assert.equal(b.destroyed, 1));
});

test('batch rejects sparse/overlapping/excess-slot inputs and bad later packets before any pass', async () => {
  const f = fake(), owner = make(f, { capacity: [3, 5], maxTiles: 4 });
  await owner.prepare({ enabled: true });
  const invalid = [[], new Array(2), [batch(f)[0], , batch(f)[2]], batch(f, [[0, 0, 3, 5], [2, 0, 3, 5]]),
    [...batch(f), batch(f)[0]], batch(f, [[0, 0, 4, 5]])];
  const noPacket = batch(f); noPacket[3].tileBuffer.size = 15; invalid.push(noPacket);
  const sparseRect = batch(f); sparseRect[2].tile = [0, 5, , 5]; invalid.push(sparseRect);
  for (const tiles of invalid) {
    const e = f.encoder(), calls = f.calls.length;
    assert.throws(() => owner.encodeBatchSample({ ...f.resources(), encoder: e, tiles }));
    assert.equal(e.passes.length, 0); assert.equal(f.calls.length, calls);
  }
  const e = f.encoder(); owner.encodeBatchSample({ ...f.resources(), encoder: e, tiles: batch(f) });
  assert.ok(e.passes.length > 0, 'Touching edges are not overlap'); await owner.dispose();
});

test('default one-slot limit rejects multi-tile encoding; maxTiles itself is bounded', async () => {
  const f = fake();
  for (const maxTiles of [0, -1, 1.5, 17, null, NaN]) assert.throws(() => make(f, { maxTiles }), /budget/);
  assert.deepEqual(f.calls, []);
  const owner = make(f); await owner.prepare({ enabled: true }); assert.equal(owner.getStatus().maxTiles, 1);
  const e = f.encoder(); assert.throws(() => owner.encodeBatchSample({ ...f.resources(), encoder: e, tiles: batch(f) }), /slot limit/);
  assert.equal(e.passes.length, 0); await owner.dispose();
});

test('memory admission includes every aligned slot and device total-buffer limits, before allocations', async () => {
  const f = fake(); f.device.limits.minStorageBufferOffsetAlignment = 512;
  // 3*5*16=240B records, padded to 512B per slot, not 240*4 or one slot.
  const owner = make(f, { capacity: [3, 5], maxTiles: 4, maxRecordBytes: 2047 });
  await assert.rejects(async () => owner.prepare({ enabled: true }), /memory budget/); assert.deepEqual(f.calls, []);
  await assert.rejects(async () => owner.prepare({ enabled: true }), /memory budget/); assert.deepEqual(f.calls, []);
  await owner.dispose();
  const small = fake(); small.device.limits.minStorageBufferOffsetAlignment = 512; small.device.limits.maxBufferSize = 2047;
  const limitOwner = make(small, { capacity: [3, 5], maxTiles: 4, maxRecordBytes: 2048 });
  await assert.rejects(limitOwner.prepare({ enabled: true }), /memory budget/); assert.deepEqual(small.calls, []);
  await limitOwner.dispose();
});

test('mid-initialization layout failure permanently latches owner failure without retrying GPU creation', async () => {
  const f = fake(), original = f.device.createBindGroupLayout;
  let layouts = 0;
  f.device.createBindGroupLayout = descriptor => {
    if (++layouts === 3) { f.calls.push('layout-failed'); throw Error('mock mid-init layout failure'); }
    return original(descriptor);
  };
  const owner = make(f);
  await assert.rejects(async () => owner.prepare({ enabled: true }), /mid-init layout failure/);
  assert.equal(layouts, 3); assert.equal(owner.getStatus().ready, false);
  assert.match(owner.getStatus().failure, /mid-init layout failure/);
  const calls = [...f.calls];
  await assert.rejects(async () => owner.prepare({ enabled: true }), /transport failed.*mid-init layout failure/);
  assert.throws(() => owner.prepare({ enabled: false }), /transport failed/);
  assert.throws(() => owner.encodeSample({}), /transport failed/);
  assert.deepEqual(f.calls, calls); assert.equal(f.buffers.length, 0);
  assert.equal(owner.getStatus().recordBytes, 0); assert.equal(owner.getStatus().ready, false);
  await owner.dispose(); assert.equal(owner.getStatus().closed, true);
  assert.equal(owner.getStatus().recordBytes, 0);
});

test('pipeline failure after partial compilation never automatically or manually retries the same owner', async () => {
  const f = fake(), original = f.device.createComputePipelineAsync;
  let attempts = 0;
  f.device.createComputePipelineAsync = async descriptor => {
    if (++attempts === 2) { f.calls.push('pipeline-failed'); throw Error('mock pipeline compile failure'); }
    return original(descriptor);
  };
  const owner = make(f);
  await assert.rejects(async () => owner.prepare({ enabled: true }), /pipeline compile failure/);
  assert.equal(attempts, 2); assert.equal(f.pipelines.length, 1);
  assert.equal(owner.getStatus().ready, false); assert.match(owner.getStatus().failure, /pipeline compile failure/);
  assert.equal(owner.getStatus().stages.filter(s => s.state === 'failed').length, 1);
  const calls = [...f.calls]; await tick(); assert.deepEqual(f.calls, calls, 'No automatic compiler retry');
  await assert.rejects(async () => owner.prepare({ enabled: true }), /transport failed.*pipeline compile failure/);
  assert.deepEqual(f.calls, calls); assert.equal(attempts, 2); assert.equal(f.buffers.length, 0);
  await owner.dispose(); assert.equal(owner.getStatus().ready, false); assert.equal(owner.getStatus().recordBytes, 0);
});
