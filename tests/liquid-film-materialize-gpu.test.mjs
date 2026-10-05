import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiquidFilmMaterializeGpu as create } from '../rhi/liquid-film-materialize-gpu.mjs';
import { filmRoutingLayout, FilmRoutingAbi } from '../engine/water/liquid-film-routing.mjs';

const source = () => readFileSync(new URL('../shaders/compute/liquid-film-materialize.wgsl', import.meta.url), 'utf8');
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
const inputs = (d, capacity, statusBytes = 16) => ({
  publication: d.createBuffer({ size: filmRoutingLayout(capacity).bytes, usage: 128 }),
  routingStatus: d.createBuffer({ size: statusBytes, usage: 128 }),
});

test('four passes, six bindings and per-encode immutable32B layout uniform', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 8 });
  const packet = inputs(d, 8);
  const first = owner.encode(d.encoder, packet), second = owner.encode(d.encoder, packet);
  assert.notEqual(first.uniforms[0], second.uniforms[0]);
  assert.deepEqual(d.dispatches.slice(0, 4).map(({ x, y, label }) => [label, x, y]),
    [['clearFilmMaterialize', 1, 1], ['validateFilmMaterialize', 1, 1],
      ['materializeFilmRecords', 1, 1], ['publishFilmMaterializeCounts', 1, 1]]);
  assert.equal(d.layouts[0].entries.length, 6);
  assert.equal(d.layouts[0].entries.filter(e => /storage/.test(e.buffer.type)).length, 5);
  assert.equal(d.layouts[0].entries[0].buffer.minBindingSize, 32);
  assert.equal(d.layouts[0].entries[1].buffer.type, 'read-only-storage');
  assert.equal(d.layouts[0].entries[2].buffer.type, 'read-only-storage');
  assert.equal(first.uniforms[0].size, 32);
  const layout = filmRoutingLayout(8);
  assert.deepEqual([...new Uint32Array(first.uniforms[0].bytes)],
    [8, layout.words, layout.bulkIds, layout.filmIds, layout.bulkPositions, layout.filmDeposits, 0, 0]);
  assert.equal(first.bulkPositions.size, 8 * 16);
  assert.equal(first.filmDeposits.size, 8 * 16);
  assert.equal(first.counts.size, 16);
  assert.equal(first.bulkPositions.usage, 128 | 4);
  assert.equal(first.counts, owner.counts);
  owner.destroy(); first.uniforms[0].destroy(); second.uniforms[0].destroy();
});

test('zero bulk still dispatches bounded clear/materialize lanes; status may exceed 16B', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 65 });
  const packet = inputs(d, 65, 32);
  const empty = owner.encode(d.encoder, packet);
  assert.equal(d.dispatches[0].label, 'clearFilmMaterialize');
  assert.equal(d.dispatches[0].x, 2);
  assert.equal(d.dispatches[1].x, 1);
  assert.equal(d.dispatches[2].x, 2);
  assert.equal(d.dispatches[3].x, 1);
  empty.uniforms[0].destroy(); owner.destroy();
});

test('invalid aliases and inexact buffers are rejected before uniform or commands', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 2 });
  const packet = inputs(d, 2);
  const smallPublished = d.createBuffer({ size: 16, usage: 128 });
  const notStorage = d.createBuffer({ size: filmRoutingLayout(2).bytes, usage: 64 });
  const shortStatus = d.createBuffer({ size: 12, usage: 128 });
  const allocations = d.allocations.length;
  for (const patch of [{ publication: owner.bulkPositions }, { routingStatus: packet.publication },
    { publication: owner.counts }, { routingStatus: owner.filmDeposits },
    { publication: smallPublished }, { publication: notStorage },
    { routingStatus: shortStatus }]) {
    assert.throws(() => owner.encode(d.encoder, { ...packet, ...patch }));
    assert.equal(d.allocations.length, allocations);
    assert.equal(d.dispatches.length, 0);
  }
  owner.destroy();
});

test('WGSL validates before copy, owns IDs, zeros tails, and never writes routing inputs', () => {
  const wgsl = source();
  assert.match(wgsl, /fn clearFilmMaterialize/);
  assert.match(wgsl, /fn validateFilmMaterialize/);
  assert.match(wgsl, /fn materializeFilmRecords/);
  assert.match(wgsl, /fn publishFilmMaterializeCounts/);
  assert.match(wgsl, /@binding\(1\) var<storage, read> publication/);
  assert.match(wgsl, /@binding\(2\) var<storage, read> routingStatus/);
  assert.match(wgsl, /atomicOr\(&counts\[3\]/);
  assert.match(wgsl, /header\[1,total,bulk,film\]/);
  assert.match(wgsl, /routingStatus acceptance \[0,total,film,bulk\]/);
  assert.match(wgsl, /p\.w == 1\.0/);
  assert.match(wgsl, /d\.w == 0\.0 && d\.z >= F32_MIN_NORMAL/);
  assert.match(wgsl, /particle > prevBulk/);
  assert.match(wgsl, /takeBulk == takeFilm/);
  assert.match(wgsl, /bulkPositions\[i\] = vec4f\(0\.0\)/);
  assert.match(wgsl, /if \(atomicLoad\(&counts\[3\]\) != 0u\) \{ return; \}/);
  assert.match(wgsl, /atomicStore\(&counts\[0\], bulk\)/);
  assert.match(wgsl, /Does not mutate publication or routingStatus/);
  assert.match(wgsl, /var<storage, read> publication/);
  assert.match(wgsl, /var<storage, read> routingStatus/);
  assert.doesNotMatch(wgsl, /math acceptance/);
});

test('failed encode releases its private uniform; late failure discards the partial encoder', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 2 });
  d.failEncode = true;
  assert.throws(() => owner.encode(d.encoder, inputs(d, 2)), /encode failed/);
  assert.equal(d.allocations.at(-1).destroys, 1);
  d.failEncode = false; d.failEntry = 'materializeFilmRecords';
  assert.throws(() => owner.encode(d.encoder, inputs(d, 2)), /encode failed/);
  assert.equal(d.dispatches.filter(x => x.label === 'clearFilmMaterialize').length, 1);
  assert.equal(d.allocations.at(-1).destroys, 1);
  owner.destroy();
});

test('retry destruction only retries retained resources and blocks further encode', async () => {
  const d = device(), owner = await create(d, source(), { capacity: 1 });
  const owned = d.allocations.slice(); owned[0].failOnce = true;
  assert.throws(() => owner.destroy(), /resource destruction/);
  assert.throws(() => owner.counts, /destroyed/);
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
  assert.equal(d.allocations.length, 3);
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
