import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidFilmGpu as create } from '../rhi/liquid-film-gpu.mjs';
import { createLiquidFilmSpec, LiquidFilmAbi } from '../engine/water/liquid-film.mjs';

const source = () => readFileSync(new URL('../shaders/compute/liquid-film.wgsl', import.meta.url), 'utf8');
const spec = createLiquidFilmSpec({ footprintM: 0.05, floorY: 0, maxVisits: 8192 });
function device() {
  const allocations = [], layouts = [], dispatches = [], scopes = [];
  const d = {
    allocations, layouts, dispatches,
    pushErrorScope(filter) { scopes.push(filter); },
    popErrorScope() {
      const filter = scopes.pop();
      return Promise.resolve((d.failAllocation && allocations.length > 0 || d.failPipelineScope)
        && filter === 'out-of-memory' ? { message: 'out of memory' } : null);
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
    if (d.failEncode || d.failEntry === label) throw Error('encode failed');
    let group;
    return { setPipeline() {}, setBindGroup(_index, value) { group = value; },
      dispatchWorkgroups(x, y) { dispatches.push({ label, x, y, group }); }, end() {},
    };
  } };
  return d;
}
const inputs = (d, queryCapacity, depositCapacity, queryCount = 1, depositCount = 1) => ({
  queries: d.createBuffer({ size: queryCapacity * 16, usage: 128 }),
  deposits: d.createBuffer({ size: depositCapacity * 16, usage: 128 }),
  published: d.createBuffer({ size: queryCapacity * 16, usage: 128 }),
  frozen: d.createBuffer({ size: queryCapacity * 16, usage: 128 }),
  queryCount, depositCount, spec,
});

test('four bounded passes, six storage buffers and per-frame immutable32B uniform', async () => {
  const d = device(), owner = await create(d, source(), { queryCapacity: 1114, depositCapacity: 2048 });
  const packet = inputs(d, 1114, 2048, 483, 631);
  const first = owner.encode(d.encoder, packet), second = owner.encode(d.encoder, packet);
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.deepEqual(d.dispatches.slice(0, 4).map(({ x, y, label }) => [label, x, y]),
    [['clearFilm', 1, 1], ['validateFilm', 10, 1], ['sampleFilm', 8, 1], ['publishFilm', 18, 1]]);
  assert.equal(d.layouts[0].entries.length, 7);
  assert.equal(d.layouts[0].entries.filter(e => /storage/.test(e.buffer.type)).length, 6);
  assert.equal(d.layouts[0].entries[0].buffer.minBindingSize, 32);
  assert.equal(first.uniforms[0].size, 32);
  assert.equal(new Uint32Array(first.uniforms[0].bytes)[0], 483);
  assert.equal(new Uint32Array(first.uniforms[0].bytes)[1], 631);
  assert.equal(d.allocations.find(b => b.label === 'liquid film candidate').size, 1114 * 16);
  assert.equal(first.published, packet.published);
  assert.equal(first.status, owner.status);
  owner.destroy(); first.uniforms[0].destroy(); second.uniforms[0].destroy();
});

test('invalid or aliased inputs are rejected before uniform or commands', async () => {
  const d = device(), owner = await create(d, source(), { queryCapacity: 2, depositCapacity: 2 });
  const packet = inputs(d, 2, 2);
  const smallPublished = d.createBuffer({ size: 16, usage: 128 });
  const allocations = d.allocations.length;
  for (const patch of [{ queries: packet.published }, { frozen: packet.published },
    { deposits: packet.queries }, { queries: owner.status },
    { queryCount: 3 }, { depositCount: 3 }, { timestampWrites: [] },
    { spec: { ...spec, footprintM: Infinity } },
    { published: smallPublished }]) {
    assert.throws(() => owner.encode(d.encoder, { ...packet, ...patch }));
    assert.equal(d.allocations.length, allocations);
    assert.equal(d.dispatches.length, 0);
  }
  owner.destroy();
});

test('zero deposits keep a legal validate dispatch and failed encode releases its private uniform', async () => {
  const d = device(), owner = await create(d, source(), { queryCapacity: 2, depositCapacity: 2 });
  const empty = owner.encode(d.encoder, inputs(d, 2, 2, 1, 0));
  assert.deepEqual(d.dispatches[0], { label: 'clearFilm', x: 1, y: 1, group: d.dispatches[0].group });
  assert.equal(d.dispatches[1].x, 1);
  assert.equal(d.dispatches[2].x, 1);
  d.failEncode = true;
  assert.throws(() => owner.encode(d.encoder, inputs(d, 2, 2)), /encode failed/);
  assert.equal(d.allocations.at(-1).destroys, 1);
  empty.uniforms[0].destroy(); owner.destroy();
});

test('retry destruction only retries retained resources and blocks further encode', async () => {
  const d = device(), owner = await create(d, source(), { queryCapacity: 1, depositCapacity: 1 });
  const owned = d.allocations.slice(); owned[0].failOnce = true;
  assert.throws(() => owner.destroy(), /resource destruction/);
  assert.throws(() => owner.status, /destroyed/);
  owner.destroy(); owner.destroy();
  assert.equal(owned[0].destroys, 2);
  assert.ok(owned.slice(1).every(b => b.destroys === 1));
});

test('pipeline rejection allocates no persistent scratch', async () => {
  const d = device(); d.failPipeline = true;
  await assert.rejects(create(d, source(), { queryCapacity: 1, depositCapacity: 1 }), /bad pipeline/);
  assert.equal(d.allocations.length, 0);
});

test('WGSL diagnostics reject before pipelines or persistent allocation', async () => {
  const d = device(); d.failCompile = true;
  await assert.rejects(create(d, source(), { queryCapacity: 64, depositCapacity: 64 }), /invalid WGSL/);
  assert.equal(d.allocations.length, 0);
});

test('allocation OOM rejects and retires every persistent buffer', async () => {
  const d = device(); d.failAllocation = true;
  await assert.rejects(create(d, source(), { queryCapacity: 64, depositCapacity: 64 }), /out of memory/);
  assert.equal(d.allocations.length, 2);
  assert.ok(d.allocations.every(b => b.destroys === 1));
});

test('pipeline scope error rejects before persistent allocation', async () => {
  const d = device(); d.failPipelineScope = true;
  await assert.rejects(create(d, source(), { queryCapacity: 64, depositCapacity: 64 }), /out of memory/);
  assert.equal(d.allocations.length, 0);
});

test('late encode failure retires uniform and caller must discard partial encoder', async () => {
  const d = device(), owner = await create(d, source(), { queryCapacity: 1, depositCapacity: 1 });
  const packet = inputs(d, 1, 1);
  d.failEntry = 'sampleFilm';
  assert.throws(() => owner.encode(d.encoder, packet), /encode failed/);
  assert.equal(d.dispatches.length, 2);
  assert.equal(d.allocations.at(-1).destroys, 1);
  owner.destroy();
});

test('initialization cleanup failure preserves cause and retry ownership', async () => {
  const d = device(), allocate = d.createBuffer;
  d.failAllocation = true;
  d.createBuffer = options => { const b = allocate(options); b.failOnce = true; return b; };
  let error;
  try { await create(d, source(), { queryCapacity: 1, depositCapacity: 1 }); }
  catch (caught) { error = caught; }
  assert.match(error.cause.message, /out of memory/);
  assert.equal(typeof error.retireResources, 'function');
  error.retireResources();
  assert.ok(d.allocations.every(b => b.destroys === 2));
});

test('failed uniform cleanup preserves encode cause and exposes retry ownership', async () => {
  const d = device(), owner = await create(d, source(), { queryCapacity: 1, depositCapacity: 1 });
  const packet = inputs(d, 1, 1), allocate = d.createBuffer;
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

test('factory honors LiquidFilmAbi work and count limits', async () => {
  const d = device();
  await assert.rejects(create(d, source(), {
    queryCapacity: LiquidFilmAbi.maxQueries, depositCapacity: LiquidFilmAbi.maxDeposits,
  }), /capacity/);
  await assert.rejects(create(d, '', { queryCapacity: 1, depositCapacity: 1 }), /WGSL/);
});
