import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidImplicitFloorGpu as create } from '../rhi/liquid-implicit-floor-gpu.mjs';

const sources = () => Object.fromEntries([
  ['boundaryEnergy', 'liquid-surface-energy-boundary'], ['floorBoundary', 'liquid-floor-boundary'],
  ['implicitFloor', 'liquid-implicit-floor'],
].map(([key, file]) => [key, readFileSync(new URL(`../shaders/compute/${file}.wgsl`, import.meta.url), 'utf8')]));
const physical = { spacing: .008, epsilon: .05, gammaFV: .072, gammaFB: .031,
  gammaBV: .092, gammaBF: .047, floorY: 0 };
function device() {
  const allocations = [], layouts = [], dispatches = [], scopes = [];
  const d = {
    allocations, layouts, dispatches,
    pushErrorScope(filter) { scopes.push(filter); },
    popErrorScope() {
      const filter = scopes.pop();
      return Promise.resolve(d.failAllocation && filter === 'out-of-memory' ? { message: 'out of memory' } : null);
    },
    createBindGroupLayout(layout) { layouts.push(layout); return layout; },
    createPipelineLayout(layout) { return layout; },
    createShaderModule(module) {
      return { ...module, getCompilationInfo: async () => ({ messages: d.failCompile
        ? [{ type: 'error', message: 'invalid WGSL', lineNum: 1, linePos: 1 }] : [] }) };
    },
    createComputePipelineAsync(pipeline) {
      return d.failPipeline ? Promise.reject(Error('bad pipeline')) : Promise.resolve(pipeline);
    },
    createBuffer(spec) {
      const bytes = new ArrayBuffer(spec.size);
      const buffer = { ...spec, bytes, destroys: 0,
        getMappedRange() { return bytes; }, unmap() {},
        destroy() { this.destroys++; if (this.failOnce) { this.failOnce = false; throw Error('destroy failed'); } },
      };
      allocations.push(buffer); return buffer;
    },
    createBindGroup(group) { return group; },
  };
  d.encoder = { beginComputePass({ label }) {
    if (d.failEncode) throw Error('encode failed');
    let group;
    return { setPipeline() {}, setBindGroup(_index, value) { group = value; },
      dispatchWorkgroups(x, y) { dispatches.push({ label, x, y, group }); }, end() {},
    };
  } };
  return d;
}
const inputs = (d, capacity, countF = 1, countB = 0) => ({ physical, countF, countB,
  positions: d.createBuffer({ size: capacity * 16, usage: 128 }),
  volumes: d.createBuffer({ size: capacity * 4, usage: 128 }),
  published: d.createBuffer({ size: capacity * 16, usage: 128 }),
  frozen: d.createBuffer({ size: capacity * 16, usage: 128 }),
});

test('five bounded passes, eight storage buffers and per-frame immutable96B uniform', async () => {
  const d = device(), owner = await create(d, sources(), { capacity: 1114 });
  const packet = inputs(d, 1114, 483, 631);
  const first = owner.encode(d.encoder, packet), second = owner.encode(d.encoder, packet);
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.deepEqual(d.dispatches.slice(0, 5).map(({ x, y }) => [x, y]),
    [[1, 1], [18, 1], [12, 1114], [18, 1], [18, 1]]);
  assert.equal(d.layouts[0].entries.filter(e => /storage/.test(e.buffer.type)).length, 8);
  assert.equal(new Uint32Array(first.uniforms[0].bytes)[21], 729);
  assert.equal(d.allocations.find(b => b.label === 'implicit floor local queried densities').size, 1114 * 729 * 16);
  assert.equal(first.forces, packet.published);
  owner.destroy(); first.uniforms[0].destroy(); second.uniforms[0].destroy();
});

test('invalid or aliased inputs are rejected before uniform or commands', async () => {
  const d = device(), owner = await create(d, sources(), { capacity: 2 });
  const packet = inputs(d, 2), allocations = d.allocations.length;
  for (const patch of [{ positions: packet.published }, { frozen: packet.published },
    { volumes: packet.positions }, { positions: owner.status },
    { countF: 3 }, { timestampWrites: [] }, { physical: { ...physical, floorY: Infinity } }]) {
    assert.throws(() => owner.encode(d.encoder, { ...packet, ...patch }));
    assert.equal(d.allocations.length, allocations);
    assert.equal(d.dispatches.length, 0);
  }
  owner.destroy();
});

test('empty query dispatch is legal and failed encode releases its private uniform', async () => {
  const d = device(), owner = await create(d, sources(), { capacity: 2 });
  const empty = owner.encode(d.encoder, inputs(d, 2, 0, 0));
  assert.deepEqual(d.dispatches[2].x, 12);
  assert.deepEqual(d.dispatches[2].y, 1);
  d.failEncode = true;
  assert.throws(() => owner.encode(d.encoder, inputs(d, 2)), /encode failed/);
  assert.equal(d.allocations.at(-1).destroys, 1);
  empty.uniforms[0].destroy(); owner.destroy();
});

test('retry destruction only retries retained resources and blocks further encode', async () => {
  const d = device(), owner = await create(d, sources(), { capacity: 1 });
  const owned = d.allocations.slice(); owned[0].failOnce = true;
  assert.throws(() => owner.destroy(), /resource destruction/);
  assert.throws(() => owner.status, /destroyed/);
  owner.destroy(); owner.destroy();
  assert.equal(owned[0].destroys, 2);
  assert.ok(owned.slice(1).every(b => b.destroys === 1));
});

test('pipeline rejection allocates no persistent scratch', async () => {
  const d = device(); d.failPipeline = true;
  await assert.rejects(create(d, sources(), { capacity: 1 }), /bad pipeline/);
  assert.equal(d.allocations.length, 0);
  assert.ok(d.allocations.every(b => b.destroys === 1));
});

test('WGSL diagnostics reject before pipelines or persistent allocation', async () => {
  const d = device(); d.failCompile = true;
  await assert.rejects(create(d, sources(), { capacity: 2048 }), /invalid WGSL/);
  assert.equal(d.allocations.length, 0);
});

test('allocation OOM rejects and retires every persistent buffer', async () => {
  const d = device(); d.failAllocation = true;
  await assert.rejects(create(d, sources(), { capacity: 2048 }), /out of memory/);
  assert.equal(d.allocations.length, 4);
  assert.ok(d.allocations.every(b => b.destroys === 1));
});

test('failed uniform cleanup preserves encode cause and exposes retry ownership', async () => {
  const d = device(), owner = await create(d, sources(), { capacity: 1 });
  const packet = inputs(d, 1), allocate = d.createBuffer;
  d.createBuffer = spec => { const buffer = allocate(spec); buffer.failOnce = true; return buffer; };
  d.failEncode = true;
  let caught;
  try { owner.encode(d.encoder, packet); } catch (error) { caught = error; }
  assert.match(caught.cause.message, /encode failed/);
  assert.equal(typeof caught.retireResources, 'function');
  caught.retireResources();
  assert.equal(d.allocations.at(-1).destroys, 2);
  owner.destroy();
});
