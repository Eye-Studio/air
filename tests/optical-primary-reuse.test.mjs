import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';

globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2, COPY_DST: 4 };
globalThis.GPUTextureUsage = { STORAGE_BINDING: 1, TEXTURE_BINDING: 2 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false, cloudTransport: false, lineLighting: false };
function fake() {
  const calls = [], buffers = []; let fail = false;
  const device = { lost: new Promise(() => {}), limits: { maxTextureDimension2D: 16384, minStorageBufferOffsetAlignment: 256, maxStorageBufferBindingSize: 128 * 1024 ** 2 },
    queue: { onSubmittedWorkDone: async () => {}, writeBuffer() { throw Error('Unexpected upload'); } },
    createBuffer(d) { const b = { ...d, destroy() {} }; buffers.push(b); return b; },
    createTexture() { throw Error('Unexpected texture allocation'); }, createShaderModule(d) { return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { return d; }, createBindGroup(d) { calls.push('group'); return d; } };
  const pass = () => ({ groups: [], dispatches: [], ends: 0, setPipeline(p) { this.pipeline = p; }, setBindGroup(i, g) { this.groups[i] = g; },
    dispatchWorkgroups(...dimensions) { if (fail) throw Error('mock dispatch failed'); this.dispatches.push({ pipeline: this.pipeline, groups: [...this.groups], dimensions }); },
    end() { this.ends++; } });
  const encoder = () => ({ passes: [], beginComputePass() { calls.push('begin'); const p = pass(); this.passes.push(p); return p; } });
  const texture = (format, width = 33, height = 17, usage = 1) => ({ width, height, format, usage, createView() { return { texture: this }; } });
  const packet = () => ({ size: 16, usage: 1 });
  const resources = () => ({ sceneGroup: {}, primary: [texture('rgba32float'), ...[0, 1, 2].map(() => texture('rgba16float'))],
    colors: { lit: texture('rgba16float'), scratch: texture('rgba16float'), temp: texture('rgba16float') },
    demand: texture('r32uint', 5, 3, 2), sequenceBuffer: packet(), primaryOwner: 'ray-aperture', lateRaster: false });
  const tile = rect => ({ tile: rect, tileBuffer: packet() });
  return { device, calls, buffers, pass, encoder, texture, packet, resources, tile, fail(value) { fail = value; } };
}
async function ready(f, extra = {}) {
  const owner = createWebGPUApertureTransport({ device: f.device, h, params, sceneLayout: {}, capacity: [8, 8],
    features: { reflections: false, glossy: false }, ...extra });
  await owner.prepare({ enabled: true }); return owner;
}
const trace = e => e.passes.flatMap(p => p.dispatches);
const sampled = d => d.pipeline.compute.entryPoint === 'apertureVisibilityMain';

test('full-view primary rejects work above four million pixels before creating groups or recording commands', async () => {
  const f = fake(), owner = await ready(f), r = f.resources();
  r.primary = [f.texture('rgba32float', 4096, 4096), ...[0, 1, 2].map(() => f.texture('rgba16float', 4096, 4096))];
  r.demand = f.texture('r32uint', 512, 512, 2);
  const before = f.calls.length;
  assert.throws(() => owner.encodePrimary({ ...r, encoder: f.encoder(), tileBuffer: f.packet() }), /extent/);
  assert.equal(f.calls.length, before); await owner.dispose();
});
function equivalent(a, b) {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i].pipeline, b[i].pipeline); assert.deepEqual(a[i].dimensions, b[i].dimensions);
    assert.equal(a[i].groups[0], b[i].groups[0]);
    for (let j = 1; j < 4; j++) {
      const x = a[i].groups[j], y = b[i].groups[j]; assert.equal(x.layout, y.layout);
      assert.deepEqual(x.entries.map(e => e.binding), y.entries.map(e => e.binding));
      for (let k = 0; k < x.entries.length; k++) {
        const u = x.entries[k].resource, v = y.entries[k].resource;
        assert.equal(u.texture ?? u.buffer, v.texture ?? v.buffer); assert.equal(u.offset, v.offset); assert.equal(u.size, v.size);
      }
    }
  }
}

test('full primary bypasses continuation capacity; subsequent tile shading preserves every binding and Z lane', async () => {
  const f = fake(), o = await ready(f, { features: { reflections: true, glossy: true } }), r = f.resources();
  const tiles = [[0, 0, 8, 8], [8, 8, 8, 8]].map(f.tile), legacy = f.encoder();
  for (const tile of tiles) o.encodeSample({ ...r, ...tile, encoder: legacy });
  const encoder = f.encoder(), tileBuffer = f.packet(), count = f.buffers.length;
  const ticket = o.encodePrimary({ ...r, encoder, tileBuffer });
  assert.ok(Object.isFrozen(ticket)); assert.deepEqual(Object.keys(ticket), []);
  assert.equal(encoder.passes.length, 1); assert.equal(encoder.passes[0].ends, 1);
  assert.deepEqual(trace(encoder)[0].dimensions, [5, 3, 1]);
  assert.equal(trace(encoder)[0].pipeline, trace(legacy)[0].pipeline);
  assert.equal(trace(encoder)[0].groups[3].entries[0].resource.buffer, tileBuffer);
  for (const tile of tiles) o.encodeSample({ ...r, ...tile, encoder, primaryTicket: ticket });
  assert.equal(trace(encoder).filter(sampled).length, 1); assert.equal(f.buffers.length, count);
  equivalent(trace(legacy).filter(d => !sampled(d)), trace(encoder).filter(d => !sampled(d)));
  assert.deepEqual(trace(encoder).filter(d => d.pipeline.compute.entryPoint === 'glossyMain').map(d => d.dimensions[2]),
    [1, 1, 5, 6, 1, 1, 1, 5, 6, 1]);
  await o.dispose();
});

test('ticket reuse also skips batch primary while retaining record slots and borrowed pass ownership', async () => {
  const f = fake(), o = await ready(f, { maxTiles: 2 }), r = f.resources(), tiles = [[0, 0, 8, 8], [8, 0, 8, 8]].map(f.tile);
  const original = f.encoder(); o.encodeBatchSample({ ...r, tiles, encoder: original });
  const encoder = f.encoder(), ticket = o.encodePrimary({ ...r, encoder, tileBuffer: f.packet() }), pass = f.pass();
  o.encodeBatchSample({ ...r, tiles, encoder, pass, primaryTicket: ticket });
  assert.equal(pass.ends, 0); assert.equal(encoder.passes.length, 1);
  equivalent(trace(original).filter(d => !sampled(d)), pass.dispatches);
  const before = f.calls.length;
  assert.throws(() => o.encodeBatchSample({ ...r, tiles, pass, primaryTicket: ticket }), /ticket/);
  assert.equal(f.calls.length, before); assert.equal(pass.ends, 0);
  f.fail(true); assert.throws(() => o.encodeBatchSample({ ...r, tiles, encoder, pass, primaryTicket: ticket }), /dispatch failed/);
  assert.equal(pass.ends, 0); f.fail(false); await o.dispose();
});

test('all identity mismatches and forged/stale/cross-owner tickets reject before groups or passes', async () => {
  const f = fake(), o = await ready(f), r = f.resources(), encoder = f.encoder();
  const ticket = o.encodePrimary({ ...r, encoder, tileBuffer: f.packet() });
  const base = () => ({ ...r, primary: [...r.primary], ...f.tile([0, 0, 8, 8]), encoder, primaryTicket: ticket });
  for (const mutate of [x => { x.encoder = f.encoder(); }, x => { x.sceneGroup = {}; }, x => { x.sequenceBuffer = f.packet(); },
    x => { x.demand = { ...r.demand }; }, x => { x.primary[2] = f.texture('rgba16float'); },
    x => { x.center = true; }, x => { x.primaryTicket = {}; }, x => { x.primaryTicket = null; }]) {
    const x = base(); mutate(x); const n = f.calls.length; assert.throws(() => o.encodeSample(x), /ticket/); assert.equal(f.calls.length, n);
  }
  // Metadata snapshots retain the texture identities, not the caller array.
  o.encodeSample(base());
  const next = o.encodePrimary({ ...r, encoder, tileBuffer: f.packet() });
  assert.throws(() => o.encodeSample(base()), /stale/);
  const other = await ready(f); assert.throws(() => other.encodeSample({ ...base(), primaryTicket: next }), /ticket/);
  o.encodeSample({ ...base(), primaryTicket: undefined });
  assert.throws(() => o.encodeSample({ ...base(), primaryTicket: next }), /stale/);
  await o.dispose(); assert.throws(() => o.encodeSample(base()), /disposed/); await other.dispose();
});

test('center tickets require matching center shading and use the existing central pipeline', async () => {
  const f = fake(), o = await ready(f), r = f.resources(), encoder = f.encoder();
  const t = o.encodePrimary({ ...r, encoder, tileBuffer: f.packet(), center: true });
  assert.equal(trace(encoder)[0].pipeline.compute.module.label, 'center');
  const x = { ...r, ...f.tile([0, 0, 8, 8]), encoder, primaryTicket: t };
  assert.throws(() => o.encodeSample(x), /ticket/);
  o.encodeSample({ ...x, center: true }); assert.equal(trace(encoder).filter(sampled).length, 1);
  await o.prepare({ enabled: false }); await o.prepare({ enabled: true });
  assert.throws(() => o.encodeSample({ ...x, center: true }), /stale/); await o.dispose();
});

test('full-view primary strictly validates formats, layers, dimensions, demand and distinct packets before GPU work', async () => {
  const f = fake(), o = await ready(f);
  const changes = [x => { x.primary[1] = x.primary[2]; }, x => { delete x.primary[2]; }, x => { x.primary[1].width--; },
    x => { x.primary[0].format = 'rgba16float'; }, x => { x.primary[1].usage = 0; }, x => { x.primary[2].dimension = '3d'; },
    x => { x.primary[2].sampleCount = 4; }, x => { x.primary[3].depthOrArrayLayers = 2; }, x => { x.primary[0].width = 0; },
    x => { x.demand.width--; }, x => { x.demand.format = 'rgba16float'; }, x => { x.demand.usage = 1; },
    x => { x.demand.sampleCount = 2; }, x => { x.sequenceBuffer.size = 15; }, x => { x.tileBuffer.usage = 2; },
    x => { x.tileBuffer = x.sequenceBuffer; }, x => { x.center = 1; }, x => { x.primaryOwner = 'raster'; }, x => { x.lateRaster = true; }];
  for (const change of changes) {
    const x = { ...f.resources(), encoder: f.encoder(), tileBuffer: f.packet() }; change(x);
    const before = f.calls.length, buffers = f.buffers.length;
    assert.throws(() => o.encodePrimary(x)); assert.equal(f.calls.length, before); assert.equal(f.buffers.length, buffers);
    assert.equal(x.encoder.passes.length, 0);
  }
  await o.dispose();
});

test('failed primary dispatch closes its pass and invalidates the preceding ticket', async () => {
  const f = fake(), o = await ready(f), r = f.resources(), encoder = f.encoder();
  const old = o.encodePrimary({ ...r, encoder, tileBuffer: f.packet() });
  f.fail(true); assert.throws(() => o.encodePrimary({ ...r, encoder, tileBuffer: f.packet() }), /dispatch failed/);
  assert.equal(encoder.passes.at(-1).ends, 1); f.fail(false);
  assert.throws(() => o.encodeSample({ ...r, encoder, ...f.tile([0, 0, 8, 8]), primaryTicket: old }), /stale/);
  await o.dispose();
});
