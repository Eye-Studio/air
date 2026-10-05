import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidFilmRoutingGpu as create } from '../rhi/liquid-film-routing-gpu.mjs';
import { createFilmRoutingSpec, filmRoutingLayout, packFilmRoutingParameters,
  FilmRoutingAbi } from '../engine/water/liquid-film-routing.mjs';

const source = () => readFileSync(new URL('../shaders/compute/liquid-film-routing.wgsl', import.meta.url), 'utf8');
const spec = createFilmRoutingSpec({ floorY: -.01, radiusM: .0036,
  contactToleranceM: .00008, footprintM: .016, vesselRadiusM: .13,
  maxVerticalSpeedMps: .04, volumeM3: .008 ** 3 });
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
    createBuffer(desc) {
      const bytes = new ArrayBuffer(desc.size);
      const buffer = { ...desc, bytes, destroys: 0,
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
const inputs = (d, capacity, count = 1) => {
  const bytes = filmRoutingLayout(capacity).bytes;
  return {
    positions: d.createBuffer({ size: capacity * 16, usage: 128 }),
    velocities: d.createBuffer({ size: capacity * 16, usage: 128 }),
    vessel: d.createBuffer({ size: 48, usage: 128 }),
    rootStatus: d.createBuffer({ size: 4, usage: 128 }),
    published: d.createBuffer({ size: bytes, usage: 128 }),
    frozen: d.createBuffer({ size: bytes, usage: 128 }),
    count, spec,
  };
};

test('four bounded passes, eight storage buffers and per-frame immutable48B uniform', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 8 });
  const packet = inputs(d, 8, 3);
  const first = owner.encode(d.encoder, packet), second = owner.encode(d.encoder, packet);
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.deepEqual(d.dispatches.slice(0, 4).map(({ x, y, label }) => [label, x, y]),
    [['clearRouting', 1, 1], ['classifyRouting', 1, 1], ['packRouting', 1, 1], ['publishRouting', 2, 1]]);
  assert.equal(d.layouts[0].entries.length, 9);
  assert.equal(d.layouts[0].entries.filter(e => /storage/.test(e.buffer.type)).length, 8);
  assert.equal(d.layouts[0].entries[0].buffer.minBindingSize, 48);
  assert.equal(d.layouts[0].entries[4].buffer.minBindingSize, 4);
  assert.equal(first.uniforms[0].size, 48);
  assert.deepEqual([...new Uint32Array(first.uniforms[0].bytes)], [...packFilmRoutingParameters(3, 8, spec)]);
  assert.equal(d.allocations.find(b => b.label === 'liquid film routing candidate').size, filmRoutingLayout(8).bytes);
  assert.equal(first.published, packet.published);
  assert.equal(first.status, owner.status);
  owner.destroy(); first.uniforms[0].destroy(); second.uniforms[0].destroy();
});

test('zero count keeps a legal classify dispatch and rootStatus may exceed 4B', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 8 });
  const packet = inputs(d, 8, 0);
  packet.rootStatus = d.createBuffer({ size: 16, usage: 128 });
  const empty = owner.encode(d.encoder, packet);
  assert.equal(d.dispatches[1].label, 'classifyRouting');
  assert.equal(d.dispatches[1].x, 1);
  assert.equal(d.dispatches[3].x, Math.ceil(filmRoutingLayout(8).words / 64));
  empty.uniforms[0].destroy(); owner.destroy();
});

test('invalid counts, aliases and inexact buffers are rejected before uniform or commands', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 2 });
  const packet = inputs(d, 2);
  const smallPublished = d.createBuffer({ size: 16, usage: 128 });
  const notStorage = d.createBuffer({ size: 48, usage: 64 });
  const allocations = d.allocations.length;
  for (const patch of [{ positions: packet.published }, { frozen: packet.published },
    { velocities: packet.positions }, { vessel: owner.status }, { rootStatus: packet.frozen },
    { count: 3 }, { count: -1 }, { spec: { ...spec, radiusM: Infinity } },
    { published: smallPublished }, { vessel: notStorage }]) {
    assert.throws(() => owner.encode(d.encoder, { ...packet, ...patch }));
    assert.equal(d.allocations.length, allocations);
    assert.equal(d.dispatches.length, 0);
  }
  owner.destroy();
});

test('WGSL source has routing layout, CPU inequalities and frozen restore, not a math oracle', () => {
  const wgsl = source();
  assert.match(wgsl, /fn clearRouting/);
  assert.match(wgsl, /fn classifyRouting/);
  assert.match(wgsl, /fn packRouting/);
  assert.match(wgsl, /fn publishRouting/);
  assert.match(wgsl, /@binding\(8\) var<storage, read> frozen/);
  assert.match(wgsl, /candidate\[4u \+ i\]/);
  assert.match(wgsl, /32\.0 \* F32_EPS \* abs\(v\)/);
  assert.match(wgsl, /hypot\(x-vessel\.x,z-vessel\.z\)>boundRadius\+footprint\+guardXZ/);
  assert.match(wgsl, /do not normalize/);
  assert.match(wgsl, /published\[i\] = frozen\[i\]/);
  assert.match(wgsl, /4u \+ bulkCount/);
  assert.doesNotMatch(wgsl, /math acceptance/);
});

test('failed encode releases its private uniform; late failure discards the partial encoder', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 2 });
  d.failEncode = true;
  assert.throws(() => owner.encode(d.encoder, inputs(d, 2)), /encode failed/);
  assert.equal(d.allocations.at(-1).destroys, 1);
  d.failEncode = false; d.failEntry = 'packRouting';
  assert.throws(() => owner.encode(d.encoder, inputs(d, 2)), /encode failed/);
  assert.equal(d.dispatches.filter(x => x.label === 'clearRouting').length, 1);
  assert.equal(d.allocations.at(-1).destroys, 1);
  owner.destroy();
});

test('retry destruction only retries retained resources and blocks further encode', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 1 });
  const owned = d.allocations.slice(); owned[0].failOnce = true;
  assert.throws(() => owner.destroy(), /resource destruction/);
  assert.throws(() => owner.status, /destroyed/);
  owner.destroy(); owner.destroy();
  assert.equal(owned[0].destroys, 2);
  assert.ok(owned.slice(1).every(b => b.destroys === 1));
});

test('pipeline and compile rejection allocate no persistent scratch', async () => {
  const d = device(); d.failPipeline = true;
  await assert.rejects(create(d, source(), { capacity: 1 }), /bad pipeline/);
  assert.equal(d.allocations.length, 0);
  const c = device(); c.failCompile = true;
  await assert.rejects(create(c, source(), { capacity: 64 }), /invalid WGSL/);
  assert.equal(c.allocations.length, 0);
});

test('allocation OOM rejects and retires every persistent buffer', async () => {
  const d = device(); d.failAllocation = true;
  await assert.rejects(create(d, source(), { capacity: 64 }), /out of memory/);
  assert.equal(d.allocations.length, 2);
  assert.ok(d.allocations.every(b => b.destroys === 1));
});

test('pipeline scope error rejects before persistent allocation', async () => {
  const d = device(); d.failPipelineScope = true;
  await assert.rejects(create(d, source(), { capacity: 64 }), /out of memory/);
  assert.equal(d.allocations.length, 0);
});

test('initialization and uniform cleanup preserve cause and retry ownership', async () => {
  const d = device(), allocate = d.createBuffer;
  d.failAllocation = true;
  d.createBuffer = options => { const b = allocate(options); b.failOnce = true; return b; };
  let error;
  try { await create(d, source(), { capacity: 1 }); } catch (caught) { error = caught; }
  assert.match(error.cause.message, /out of memory/);
  error.retireResources();
  assert.ok(d.allocations.every(b => b.destroys === 2));
  const e = device(), owner = await create(e, source(), { capacity: 1 });
  const packet = inputs(e, 1), make = e.createBuffer;
  e.createBuffer = desc => { const buffer = make(desc); buffer.failOnce = true; return buffer; };
  e.failEncode = true;
  let caught;
  try { owner.encode(e.encoder, packet); } catch (err) { caught = err; }
  assert.match(caught.cause.message, /encode failed/);
  caught.retireResources();
  assert.equal(e.allocations.at(-1).destroys, 2);
  owner.destroy();
});

test('factory honors FilmRoutingAbi capacity', async () => {
  const d = device();
  await assert.rejects(create(d, source(), { capacity: FilmRoutingAbi.maxParticles + 1 }), /capacity/);
  await assert.rejects(create(d, '', { capacity: 1 }), /WGSL/);
});
