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
  const calls = [], buffers = []; let fail;
  const device = { lost: new Promise(() => {}), limits: { minStorageBufferOffsetAlignment: 512,
    maxStorageBufferBindingSize: 128 * 1024 ** 2, maxBufferSize: 2 ** 30 },
    queue: { onSubmittedWorkDone: async () => {}, writeBuffer() { throw Error('Unexpected encode upload'); } },
    createBuffer(d) { const b = { ...d, destroyed: 0, destroy() { this.destroyed++; } }; calls.push('buffer'); buffers.push(b); return b; },
    createShaderModule(d) { return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createBindGroupLayout(d) { return d; }, createPipelineLayout(d) { return d; },
    async createComputePipelineAsync(d) { return d; }, createBindGroup(d) { calls.push('group'); return d; } };
  const pass = () => ({ groups: [], dispatches: [], ends: 0,
    setPipeline(p) { if (fail === 'pipeline') throw Error('mock pipeline'); this.pipeline = p; },
    setBindGroup(i, group) { if (fail === 'bind') throw Error('mock bind'); this.groups[i] = group; },
    dispatchWorkgroups(...dimensions) {
      if (fail === 'dispatch') throw Error('mock dispatch');
      this.dispatches.push({ pipeline: this.pipeline, dimensions, groups: [...this.groups] });
    }, end() { this.ends++; } });
  const encoder = () => ({ passes: [], beginComputePass() { calls.push('begin'); const p = pass(); this.passes.push(p); return p; } });
  const texture = (format, width = 32, height = 16, usage = 1) => ({ format, width, height, usage, createView() { return { texture: this }; } });
  const resources = () => ({ sceneGroup: { borrowedScene: true },
    primary: [texture('rgba32float'), ...[0, 1, 2].map(() => texture('rgba16float'))],
    colors: { lit: texture('rgba16float'), scratch: texture('rgba16float'), temp: texture('rgba16float') },
    demand: texture('r32uint', 4, 2, 2), sequenceBuffer: { size: 16, usage: 1 }, primaryOwner: 'ray-aperture', lateRaster: false });
  const tile = rect => ({ tile: rect, tileBuffer: { size: 16, usage: 1 } });
  return { device, calls, buffers, pass, encoder, resources, tile, fail(value) { fail = value; } };
}
async function ready(f, extra = {}) {
  const owner = createWebGPUApertureTransport({ device: f.device, h, params, features: { reflections: true, glossy: true },
    sceneLayout: {}, capacity: [16, 8], ...extra });
  await owner.prepare({ enabled: true }); return owner;
}
const trace = encoder => encoder.passes.flatMap(p => p.dispatches);
function same(a, b) {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i].pipeline, b[i].pipeline); assert.deepEqual(a[i].dimensions, b[i].dimensions);
    assert.equal(a[i].groups[0], b[i].groups[0]);
    for (let g = 1; g < 4; g++) {
      const x = a[i].groups[g], y = b[i].groups[g]; assert.equal(x.layout, y.layout);
      assert.deepEqual(x.entries.map(e => e.binding), y.entries.map(e => e.binding));
      for (let n = 0; n < x.entries.length; n++) {
        const u = x.entries[n].resource, v = y.entries[n].resource;
        assert.equal(u.texture ?? u.buffer, v.texture ?? v.buffer);
        assert.equal(u.offset, v.offset); assert.equal(u.size, v.size);
      }
    }
  }
}

test('one external pass preserves tile-major/stage-minor pipeline, resource and all-Z traces exactly', async () => {
  const f = fake(), owner = await ready(f), resources = f.resources(), tiles = [[0, 0, 16, 8], [16, 8, 16, 8]].map(f.tile);
  const encoder = f.encoder(), expectedOutput = resources.colors.scratch;
  for (const tile of tiles) assert.equal(owner.encodeSample({ ...resources, ...tile, encoder }), expectedOutput);
  assert.equal(encoder.passes.length, 32); assert.ok(encoder.passes.every(p => p.ends === 1));
  const external = f.pass(), allocationCount = f.buffers.length;
  for (const tile of tiles) assert.equal(owner.encodeSample({ ...resources, ...tile, pass: external,
    encoder: { beginComputePass() { throw Error('Must not begin borrowed pass'); } } }), expectedOutput);
  assert.equal(external.ends, 0); assert.equal(f.buffers.length, allocationCount);
  same(trace(encoder), external.dispatches);
  assert.deepEqual(external.dispatches.filter(d => d.pipeline.compute.entryPoint === 'glossyMain').map(d => d.dimensions[2]),
    [1, 1, 5, 6, 1, 1, 1, 5, 6, 1]);
  external.end(); assert.equal(external.ends, 1); await owner.dispose();
});

test('borrowed pass preserves multi-slot stage-major batch order and disjoint aligned record slices', async () => {
  const f = fake(), owner = await ready(f, { capacity: [3, 5], maxTiles: 4 }), resources = f.resources();
  const tiles = [[0, 0, 3, 5], [3, 0, 3, 5], [0, 5, 3, 5], [3, 5, 3, 5]].map(f.tile);
  const encoder = f.encoder(), external = f.pass();
  owner.encodeBatchSample({ ...resources, tiles, encoder });
  owner.encodeBatchSample({ ...resources, tiles, pass: external });
  assert.equal(encoder.passes.length, 16); assert.equal(external.dispatches.length, 64); assert.equal(external.ends, 0);
  same(trace(encoder), external.dispatches);
  for (const dispatches of encoder.passes.slice(1).map(p => p.dispatches)) {
    let end = 0;
    for (const d of dispatches) {
      const r = d.groups[2].entries[0].resource;
      assert.equal(r.offset % 512, 0); assert.ok(r.offset >= end); end = r.offset + r.size; assert.ok(end <= r.buffer.size);
    }
  }
  await owner.dispose();
});

test('malformed external pass rejects before bind groups, uploads, allocations or encoder access', async () => {
  const f = fake(), owner = await ready(f, { features: { reflections: false, glossy: false } });
  for (const pass of [null, false, {}, { setPipeline() {}, setBindGroup() {} },
    { setPipeline: true, setBindGroup() {}, dispatchWorkgroups() {} }]) {
    const before = f.calls.length;
    assert.throws(() => owner.encodeSample({ ...f.resources(), ...f.tile([0, 0, 1, 1]), pass,
      encoder: { beginComputePass() { throw Error('Should reject earlier'); } } }), /compute pass/);
    assert.equal(f.calls.length, before);
  }
  assert.throws(() => owner.encodeSample({ ...f.resources(), ...f.tile([0, 0, 1, 1]) }), /resources/);
  await owner.dispose();
});

test('borrowed-pass input validation retains sparse/overlap/slot/policy guards before any dispatch', async () => {
  const f = fake(), owner = await ready(f, { maxTiles: 2 }), resources = f.resources(), pass = f.pass();
  const badTiles = [[], new Array(2), [f.tile([0, 0, 2, 2]), f.tile([1, 0, 2, 2])],
    [f.tile([0, 0, 1, 1]), f.tile([2, 0, 1, 1]), f.tile([4, 0, 1, 1])], [f.tile([0, 0, 17, 1])]];
  for (const tiles of badTiles) {
    const before = f.calls.length; assert.throws(() => owner.encodeBatchSample({ ...resources, tiles, pass }));
    assert.equal(f.calls.length, before); assert.equal(pass.dispatches.length, 0); assert.equal(pass.ends, 0);
  }
  assert.throws(() => owner.encodeSample({ ...resources, ...f.tile([0, 0, 1, 1]), pass, primaryOwner: 'raster' }), /primary/);
  await owner.dispose();
});

test('external passes are never ended on pipeline, binding or dispatch failure; default passes still close', async () => {
  const f = fake(), owner = await ready(f, { features: { reflections: false, glossy: false } }), resources = f.resources();
  for (const operation of ['pipeline', 'bind', 'dispatch']) {
    f.fail(operation); const external = f.pass(), encoder = f.encoder();
    assert.throws(() => owner.encodeSample({ ...resources, ...f.tile([0, 0, 1, 1]), pass: external }), new RegExp(`mock ${operation}`));
    assert.equal(external.ends, 0);
    assert.throws(() => owner.encodeSample({ ...resources, ...f.tile([0, 0, 1, 1]), encoder }), new RegExp(`mock ${operation}`));
    assert.equal(encoder.passes.length, 1); assert.equal(encoder.passes[0].ends, 1);
  }
  f.fail(null); await owner.dispose();
});

test('central and reflection-off selection remain unchanged with a caller-owned pass', async () => {
  const f = fake(), owner = await ready(f, { features: { reflections: false, glossy: false } }), resources = f.resources();
  const encoder = f.encoder(), pass = f.pass(), args = { ...resources, ...f.tile([0, 0, 16, 8]), center: true };
  owner.encodeSample({ ...args, encoder }); owner.encodeSample({ ...args, pass }); same(trace(encoder), pass.dispatches);
  assert.equal(pass.dispatches[0].pipeline.compute.module.label, 'center');
  assert.equal(pass.dispatches.at(-1).pipeline.compute.entryPoint, 'apertureBaseHdrMain');
  assert.ok(pass.dispatches.every(d => !['specularMain', 'glossyMain'].includes(d.pipeline.compute.entryPoint)));
  assert.equal(pass.ends, 0); await owner.dispose();
});
