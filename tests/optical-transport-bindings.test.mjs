import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';

globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2, COPY_DST: 4 };
globalThis.GPUTextureUsage = { STORAGE_BINDING: 1, TEXTURE_BINDING: 2 };
globalThis.GPUShaderStage = { COMPUTE: 4 };
const h = withApertureLensState(await loadRayTransport('glass'));
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false, cloudTransport: false, lineLighting: false };
function fake() {
  const groups = [], buffers = [], calls = [];
  const device = { lost: new Promise(() => {}), limits: { minStorageBufferOffsetAlignment: 512, maxStorageBufferBindingSize: 128 * 1024 ** 2 },
    queue: { onSubmittedWorkDone: async () => {}, writeBuffer() { throw Error('Unexpected upload'); } },
    createBuffer(d) { calls.push('buffer'); const b = { ...d, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(b); return b; },
    createShaderModule(d) { return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { return d; }, createBindGroup(d) { calls.push('group'); groups.push(d); return d; } };
  const encoder = () => ({ passes: [], beginComputePass() {
    const p = { bindings: [], dispatches: [], ended: false, setPipeline(v) { this.pipeline = v; }, setBindGroup(i, v) { this.bindings[i] = v; },
      dispatchWorkgroups(...dimensions) { this.dispatches.push({ pipeline: this.pipeline, dimensions, groups: [...this.bindings] }); }, end() { this.ended = true; } };
    this.passes.push(p); return p;
  } });
  const texture = format => ({ width: 32, height: 16, format, usage: 1, createView() { return { texture: this }; } });
  const resources = () => ({ sceneGroup: {}, primary: [texture('rgba32float'), ...[0, 1, 2].map(() => texture('rgba16float'))],
    colors: { lit: texture('rgba16float'), scratch: texture('rgba16float'), temp: texture('rgba16float') },
    demand: { ...texture('r32uint'), width: 4, height: 2, usage: 2 }, sequenceBuffer: { size: 16, usage: 1 }, primaryOwner: 'ray-aperture', lateRaster: false });
  const tile = (x = 0) => ({ tile: [x, 0, 2, 2], tileBuffer: { size: 16, usage: 1 } });
  return { device, groups, buffers, calls, encoder, resources, texture, tile };
}
const make = (f, options = {}) => createWebGPUApertureTransport({ device: f.device, h, params, features: { reflections: false, glossy: false },
  sceneLayout: {}, capacity: [2, 2], ...options });
async function ready(f, options) { const owner = make(f, options); await owner.prepare({ enabled: true }); return owner; }
function run(owner, f, resources, tiles) {
  const encoder = f.encoder(); const output = owner.encodeBatchSample({ ...resources, tiles, encoder }); return { encoder, output };
}
const trace = e => e.passes.flatMap(p => p.dispatches);
const cache = owner => owner.getStatus().bindingCache;
const resource = (d, group, binding) => d.groups[group].entries.find(e => e.binding === binding).resource;

test('cache default is Off, policy is strict and repeated Off encoding creates fresh groups', async () => {
  const f = fake();
  for (const bindingCache of [null, 0, 1, 'true', {}, []]) assert.throws(() => make(f, { bindingCache }), /boolean/);
  assert.equal(f.groups.length, 0); assert.equal(f.buffers.length, 0);
  const owner = await ready(f), r = f.resources(), tiles = [f.tile()];
  run(owner, f, r, tiles); const first = f.groups.length; run(owner, f, r, tiles); assert.equal(f.groups.length, first * 2);
  assert.equal(cache(owner).enabled, false); assert.equal(cache(owner).tileEntries, 0);
  assert.deepEqual(cache(owner).hits, { io: 0, optical: 0, tile: 0, records: 0 }); await owner.dispose();
});

test('cache preserves shader, dispatch order, all Z lanes and resource ranges vs uncached staged encoding', async () => {
  const f = fake(), options = { features: { reflections: true, glossy: true } };
  const a = await ready(f, options), b = await ready(f, { ...options, bindingCache: true });
  const r = f.resources(), tiles = [f.tile()], old = run(a, f, r, tiles), current = run(b, f, r, tiles);
  assert.equal(old.output, current.output);
  const x = trace(old.encoder), y = trace(current.encoder); assert.equal(x.length, 16); assert.equal(y.length, x.length);
  for (let i = 0; i < x.length; i++) {
    assert.equal(x[i].pipeline.compute.module.code, y[i].pipeline.compute.module.code);
    assert.deepEqual(x[i].dimensions, y[i].dimensions);
    assert.equal(x[i].groups[0], y[i].groups[0]);
    for (let g = 1; g < 4; g++) {
      assert.deepEqual(x[i].groups[g].layout.entries, y[i].groups[g].layout.entries);
      const u = x[i].groups[g].entries, v = y[i].groups[g].entries;
      assert.deepEqual(u.map(e => e.binding), v.map(e => e.binding));
      for (let j = 0; j < u.length; j++) {
        const p = u[j].resource, q = v[j].resource;
        if (p.buffer?.label?.endsWith('tile-records')) assert.equal(p.buffer.label, q.buffer.label);
        else assert.equal(p.texture ?? p.buffer, q.texture ?? q.buffer);
        assert.equal(p.offset, q.offset); assert.equal(p.size, q.size);
      }
    }
  }
  const groups = f.groups.length, buffers = f.buffers.length;
  const repeated = run(b, f, r, tiles); assert.equal(f.groups.length, groups); assert.equal(f.buffers.length, buffers);
  assert.ok(repeated.encoder.passes.every(p => p.ended));
  assert.deepEqual(cache(b).hits, { io: 1, optical: 1, tile: 1, records: cache(b).misses.records });
  assert.ok(cache(b).recordGroups <= 6); await a.dispose(); await b.dispose();
});

test('one IO bundle keys all seven identities; one optical bundle keys sequence and demand independently', async () => {
  const f = fake(), o = await ready(f, { bindingCache: true }), r = f.resources(), t = [f.tile()];
  run(o, f, r, t);
  for (let i = 0; i < 7; i++) {
    const modified = { ...r, primary: [...r.primary], colors: { ...r.colors } };
    if (i < 4) modified.primary[i] = f.texture(i ? 'rgba16float' : 'rgba32float');
    else modified.colors[['lit', 'scratch', 'temp'][i - 4]] = f.texture('rgba16float');
    const before = cache(o); run(o, f, modified, t);
    assert.equal(cache(o).misses.io, before.misses.io + 1);
    assert.equal(cache(o).hits.optical, before.hits.optical + 1); assert.equal(cache(o).ioBundles, 1);
    run(o, f, r, t); // Replaced bundle must not retain an unbounded older-view cache.
  }
  const original = r.sequenceBuffer; r.sequenceBuffer = { size: 16, usage: 1 };
  let before = cache(o); run(o, f, r, t); assert.equal(cache(o).misses.optical, before.misses.optical + 1);
  r.sequenceBuffer = original; before = cache(o); run(o, f, r, t); assert.equal(cache(o).misses.optical, before.misses.optical + 1);
  r.demand = { ...r.demand }; before = cache(o); run(o, f, r, t);
  assert.equal(cache(o).misses.optical, before.misses.optical + 1); assert.equal(cache(o).hits.io, before.hits.io + 1);
  assert.equal(cache(o).opticalBundles, 1); await o.dispose();
});

test('tile LRU obeys 256/maxTiles bound, refreshes hits, evicts old entries and disposal clears references', async () => {
  const f = fake(), o = await ready(f, { bindingCache: true, maxTiles: 4 }), r = f.resources();
  const tiles = Array.from({ length: 65 }, () => f.tile());
  for (let i = 0; i < 64; i++) run(o, f, r, [tiles[i]]);
  assert.equal(cache(o).tileLimit, 64); assert.equal(cache(o).tileEntries, 64);
  run(o, f, r, [tiles[0]]); run(o, f, r, [tiles[64]]);
  const previous = cache(o); run(o, f, r, [tiles[0]]); assert.equal(cache(o).hits.tile, previous.hits.tile + 1);
  const misses = cache(o).misses.tile; run(o, f, r, [tiles[1]]); assert.equal(cache(o).misses.tile, misses + 1);
  assert.equal(cache(o).tileEntries, 64); assert.ok(cache(o).recordGroups <= 64 * 2);
  const exposed = o.getStatus(); exposed.bindingCache.hits.tile = -1; assert.ok(cache(o).hits.tile >= 0);
  await o.dispose(); assert.equal(cache(o).tileEntries, 0); assert.equal(cache(o).recordGroups, 0);
  assert.equal(cache(o).ioBundles, 0); assert.equal(cache(o).opticalBundles, 0);
  assert.ok(f.buffers.every(b => b.destroyed === 1));
});

test('same tile buffer at a different slot cannot reuse a wrong record offset or range', async () => {
  const f = fake(), o = await ready(f, { bindingCache: true, maxTiles: 2 }), r = f.resources(), a = f.tile(0), b = f.tile(2);
  const first = run(o, f, r, [a, b]), second = run(o, f, r, [b, a]);
  const rolePasses = e => e.passes.filter(p => p.pipeline.compute.entryPoint === 'directMain');
  for (const pass of rolePasses(second.encoder)) for (let slot = 0; slot < 2; slot++) {
    const d = pass.dispatches[slot], slice = resource(d, 2, 0), tile = resource(d, 2, 1);
    assert.equal(slice.offset, slot * 512); assert.equal(slice.size, 4 * 16);
    assert.equal(tile.buffer, [b, a][slot].tileBuffer);
  }
  assert.ok(cache(o).recordGroups > 2, 'Both slot keys retained for the same tile-buffer identities');
  const count = f.groups.length; run(o, f, r, [a, b]); assert.equal(f.groups.length, count);
  assert.equal(trace(first.encoder).length, trace(second.encoder).length); await o.dispose();
});

test('warm-cache hits never bypass packet, texture, tile or ownership validation', async () => {
  const f = fake(), o = await ready(f, { bindingCache: true }), r = f.resources(), t = [f.tile()]; run(o, f, r, t);
  const changes = [x => { x.sequenceBuffer.size = 15; }, x => { x.demand.width++; }, x => { x.primary[1].usage = 0; },
    x => { x.colors.temp = x.colors.scratch; }, x => { x.tiles[0].tileBuffer.usage = 0; },
    x => { x.tiles[0].tile[2] = 3; }, x => { x.primaryOwner = 'raster'; }];
  for (const change of changes) {
    const old = { size: r.sequenceBuffer.size, width: r.demand.width, usage: r.primary[1].usage,
      tileUsage: t[0].tileBuffer.usage, rect: [...t[0].tile] };
    const x = { ...r, colors: { ...r.colors }, tiles: t, encoder: f.encoder() };
    change(x); const before = cache(o), groups = f.groups.length;
    assert.throws(() => o.encodeBatchSample(x)); assert.deepEqual(cache(o), before);
    assert.equal(f.groups.length, groups); assert.equal(x.encoder.passes.length, 0);
    r.sequenceBuffer.size = old.size; r.demand.width = old.width; r.primary[1].usage = old.usage;
    t[0].tileBuffer.usage = old.tileUsage; t[0].tile.splice(0, 4, ...old.rect);
  }
  await o.dispose();
});
