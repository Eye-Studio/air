import test from 'node:test';
import assert from 'node:assert/strict';
import { packBoundaryNeighborParameters as pack, BOUNDARY_NEIGHBOR_ENTRIES } from '../engine/water/boundary-neighbor-parameters.mjs';
import { createLiquidBoundaryNeighborsGpu } from '../rhi/liquid-boundary-neighbors-gpu.mjs';
const settings = { sortCapacity: 8, maxEdges: 100, kernelSupport: .024 };
function mock(failure) {
  const buffers = [], passes = [], groups = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; }, async popErrorScope() { depth--; return null; },
    createBindGroupLayout: x => x, createPipelineLayout: x => x, createShaderModule: x => x,
    async createComputePipelineAsync(d) { if (failure === 'pipeline') throw Error('pipeline failed'); return d.compute.entryPoint; },
    createBuffer(d) {
      const memory = new ArrayBuffer(d.size);
      const b = { ...d, memory, destroyed: false, getMappedRange: () => memory, unmap() {}, destroy() { this.destroyed = true; } };
      buffers.push(b); return b;
    },
    createBindGroup(d) { if (failure === 'group') throw Error('group failed'); groups.push(d); return d; },
    queue: { submit() { throw Error('must not submit'); }, writeBuffer() { throw Error('must not upload'); } },
  };
  const encoder = { beginComputePass(d) {
    const p = { name: d.label, timing: d.timestampWrites }; passes.push(p);
    return { setPipeline(x) { p.pipeline = x; }, setBindGroup(i, g) { p.group = g; },
      dispatchWorkgroups(n) { p.n = n; }, end() {} };
  } };
  return { device, encoder, buffers, passes, groups, depth: () => depth };
}

test('neighbor parameters retain normal padded support and bound sort/work without row truncation', () => {
  const words = pack({ ...settings, count: 7 }), metric = new Float32Array(words.buffer);
  assert.equal(words.byteLength, 64); assert.deepEqual([...words.slice(0, 4)], [7, 8, 100, 2000000]);
  assert.ok(metric[6] > metric[4]); assert.equal(metric[5], metric[6] * 2);
  for (const patch of [{ count: 9 }, { count: -1 }, { sortCapacity: 7 }, { sortCapacity: 131072 },
    { maxEdges: 0 }, { maxEdges: 16000001 }, { maxVisits: 2000001 }, { kernelSupport: NaN },
    { kernelSupport: 1e-50 }, { sortK: 4, sortJ: 3 }, { sortK: 16, sortJ: 8 }])
    assert.throws(() => pack({ ...settings, count: 7, ...patch }));
});

test('indexed static reuse sorts only current fluid cells and packs bounded cache metadata', async () => {
  const m = mock(), owner = await createLiquidBoundaryNeighborsGpu(m.device, '// source', settings);
  const staticCache = { count: 5, countF: 3, kernelSupport: Math.fround(settings.kernelSupport),
    staticRevision: 'floor-v1', indexed: true, neighborWords: 100, sortCapacity: 8,
    offsets: { size: 56, usage: 128 }, neighbors: { size: 528, usage: 128 } };
  const positions = { size: 128, usage: 128 };
  for (const patch of [{ neighborWords: 101 }, { sortCapacity: 4 }, { neighbors: { size: 400, usage: 128 } }])
    assert.throws(() => owner.encode(m.encoder, { positions, count: 5,
      staticRevision: 'floor-v1', staticCache: { ...staticCache, ...patch } }));
  const result = owner.encode(m.encoder, { positions, count: 5, staticCache, staticRevision: 'floor-v1' });
  assert.equal(result.dispatches, 11);
  assert.deepEqual(result.uniforms.slice(2, 5).map(b => [...new Uint32Array(b.memory).slice(8)]),
    [[2, 1, 3, 2, 100, 8, 4, 0], [4, 2, 3, 2, 100, 8, 4, 0], [4, 1, 3, 2, 100, 8, 4, 0]]);
  assert.equal(result.rawBytes, 128); assert.equal(result.raw.size, 144);
  owner.destroy(); result.uniforms.forEach(b => b.destroy());
});

test('GPU-only builder encodes immutable bitonic stages and returns private count-sized CSR views', async () => {
  const m = mock(), owner = await createLiquidBoundaryNeighborsGpu(m.device, '// source', settings);
  const positions = { size: 8 * 16, usage: 128 };
  const querySet = {};
  assert.throws(() => owner.encode(m.encoder, { positions, count: 5,
    timestampWrites: {}, phaseTimestampWrites: [] }), /not both/);
  assert.equal(m.passes.length, 0);
  const result = owner.encode(m.encoder, { positions, count: 5,
    timestampWrites: { querySet, beginningOfPassWriteIndex: 8, endOfPassWriteIndex: 9 } });
  assert.equal(result.dispatches, 14); // Six bitonic stages + eight nonsort phases.
  assert.deepEqual(m.passes[0].timing, { querySet, beginningOfPassWriteIndex: 8 });
  assert.deepEqual(m.passes.at(-1).timing, { querySet, endOfPassWriteIndex: 9 });
  assert.ok(m.passes.slice(1, -1).every(p => p.timing === undefined));
  assert.deepEqual(m.passes.map(p => p.name), [BOUNDARY_NEIGHBOR_ENTRIES[0], BOUNDARY_NEIGHBOR_ENTRIES[1],
    ...Array(6).fill(BOUNDARY_NEIGHBOR_ENTRIES[2]), ...BOUNDARY_NEIGHBOR_ENTRIES.slice(3)]);
  const sortWords = result.uniforms.slice(2, 8).map(b => [...new Uint32Array(b.memory).slice(8, 10)]);
  assert.deepEqual(sortWords, [[2, 1], [4, 2], [4, 1], [8, 4], [8, 2], [8, 1]]);
  assert.equal(result.offsetBytes, 24);
  assert.ok(m.groups.every(g => g.entries[4].resource.size === 24));
  assert.ok(m.groups.every(g => g.entries[1].resource.size === 80));
  assert.equal(result.status, owner.status); assert.equal(m.depth(), 0);
  owner.destroy(); owner.destroy();
  assert.ok(m.buffers.slice(0, 7).every(b => b.destroyed));
  assert.ok(result.uniforms.every(b => !b.destroyed));
  assert.throws(() => owner.encode(m.encoder, { positions, count: 5 }), /destroyed/);
});

test('binding failures before recording destroy uniforms; failed pipelines destroy all owned scratch', async () => {
  const m = mock('group'), owner = await createLiquidBoundaryNeighborsGpu(m.device, '// source', settings);
  assert.throws(() => owner.encode(m.encoder, { positions: { size: 128, usage: 128 }, count: 5 }), /group failed/);
  assert.equal(m.passes.length, 0); assert.ok(m.buffers.slice(7).every(b => b.destroyed)); owner.destroy();
  const failed = mock('pipeline');
  await assert.rejects(createLiquidBoundaryNeighborsGpu(failed.device, '// source', settings), /pipeline failed/);
  assert.equal(failed.depth(), 0); assert.ok(failed.buffers.every(b => b.destroyed));
});

test('static topology reuse checks explicit epoch and disjoint buffers before encoding', async () => {
  const m = mock(), owner = await createLiquidBoundaryNeighborsGpu(m.device, '// source', settings);
  const positions = { size: 128, usage: 128 };
  const staticCache = { count: 5, countF: 2, kernelSupport: Math.fround(settings.kernelSupport),
    staticRevision: 'floor-v1', offsets: { size: 72, usage: 128 }, neighbors: { size: 400, usage: 128 } };
  for (const patch of [{ staticRevision: 'floor-v2' }, { staticRevision: undefined },
    { staticCache: { ...staticCache, count: 4 } },
    { staticCache: { ...staticCache, offsets: positions } }])
    assert.throws(() => owner.encode(m.encoder, { positions, count: 5, staticCache, staticRevision: 'floor-v1', ...patch }));
  assert.equal(m.passes.length, 0);
  const result = owner.encode(m.encoder, { positions, count: 5, staticCache, staticRevision: 'floor-v1' });
  assert.equal(result.dispatches, 8);
  assert.ok(result.uniforms.every(b => new Uint32Array(b.memory)[10] === 2 && new Uint32Array(b.memory)[11] === 1));
  assert.ok(m.groups.every(g => g.entries[7].resource.buffer === staticCache.offsets));
  assert.ok(m.groups.every(g => g.entries[8].resource.buffer === staticCache.neighbors));
  owner.destroy(); result.uniforms.forEach(b => b.destroy());
});
