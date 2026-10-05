import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assembleSparseLiquidFilm } from '../engine/water/liquid-film-source.mjs';
import { createLiquidFilmSpec } from '../engine/water/liquid-film.mjs';
import { createSparseLiquidFilmGpu, packSparseLiquidFilmParameters } from '../rhi/liquid-sparse-film-gpu.mjs';

const spec = () => createLiquidFilmSpec({ footprintM: .016, floorY: 0, maxVisits: 8192 });
const options = () => ({ depositCapacity: 8, referenceCapacity: 16, tileCapacity: 8, nodeCapacity: 1024,
  pitch: .008, tileCells: 8, spec: spec() });


function mock() {
  const buffers = [], ops = [], layouts = [], scopes = [];
  const device = {
    pushErrorScope(kind) { scopes.push(kind); }, async popErrorScope() { scopes.pop(); return null; },
    createBindGroupLayout(x) { layouts.push(x); return x; }, createPipelineLayout(x) { return x; },
    createShaderModule(x) { return x; }, async createComputePipelineAsync(x) { return { entry: x.compute.entryPoint }; },
    createBuffer(x) {
      const memory = new ArrayBuffer(x.size); const b = { ...x, memory, destroyed: false,
        getMappedRange: () => memory, unmap() {}, destroy() { this.destroyed = true; } };
      buffers.push(b); return b;
    },
    createBindGroup(x) { return x; },
    queue: { submit() { throw Error('unexpected submit'); }, writeBuffer() { throw Error('unexpected queue write'); } },
  };
  const encoder = {
    copyBufferToBuffer(...args) { ops.push({ copy: args }); },
    beginComputePass() {
      const record = {}; ops.push(record);
      return { setPipeline(p) { record.entry = p.entry; }, setBindGroup(_, g) { record.group = g; },
        dispatchWorkgroups(n) { record.groups = n; }, end() {} };
    },
  };
  const input = {
    deposits: { size: 16, usage: 128 }, plan: { size: (8 + 8 * 4 + 16) * 4, usage: 128 },
    planStatus: { size: 16, usage: 128 }, vessel: { size: 48, usage: 128 },
    planParameters: { referenceCapacity: 16, tileCapacity: 8, pitch: .008, tileCells: 8,
      supportRadius: Math.fround(.016), planarFilm: true },
  };
  return { device, encoder, buffers, ops, layouts, input, scopes };
}

test('sparse film ABI rejects malformed budgets before allocation', () => {
  const p = options(), words = packSparseLiquidFilmParameters(p);
  assert.equal(words.byteLength, 48);
  assert.deepEqual([...words.slice(0, 4)], [8, 16, 8, 1024]);
  assert.equal(words[8], 8192);
  assert.equal(words[9], 16777216);
  assert.equal(words[10], 32 + 32 + 4096);
  assert.equal(words[11], 0);
  const floats = new Float32Array(words.buffer);
  assert.equal(floats[4], Math.fround(.008));
  assert.equal(floats[5], Math.fround(.016));
  assert.equal(floats[6], 0);
  assert.equal(floats[7], 8);
  for (const change of [{ depositCapacity: 0 }, { depositCapacity: 8193 }, { nodeCapacity: 0 },
    { nodeCapacity: 1048577 }, { maxTotalVisits: 0 }, { maxTotalVisits: 1000000001 },
    { referenceCapacity: 3 }, { tileCells: 17 }, { pitch: NaN },
    { spec: { ...p.spec, footprintM: NaN } }]) {
    assert.throws(() => packSparseLiquidFilmParameters({ ...p, ...change }), RangeError);
  }
});

test('field assembly preserves one compensated film kernel and nine bindings', () => {
  const core = readFileSync(new URL('../shaders/compute/liquid-film.wgsl', import.meta.url), 'utf8');
  const body = readFileSync(new URL('../shaders/compute/liquid-sparse-film.wgsl', import.meta.url), 'utf8');
  const support = readFileSync(new URL('../shaders/compute/liquid-sparse-support.wgsl', import.meta.url), 'utf8');
  const surface = readFileSync(new URL('../shaders/compute/liquid-surface.wgsl', import.meta.url), 'utf8');
  const source = assembleSparseLiquidFilm(body, core, support, surface);
  assert.equal((source.match(/fn filmWideKernel\(/g) ?? []).length, 1);
  assert.equal((source.match(/fn filmWideAdd\(/g) ?? []).length, 1);
  assert.ok(source.includes('const FILM_PI'));
  assert.equal((source.match(/@binding\(/g) ?? []).length, 9);
  assert.ok(!body.includes('fn filmWideKernel'));
  const stages = [
    ['clearSparseFilmField', 64], ['prepareSparseFilmField', 1], ['validateSparseFilmTiles', 64],
    ['validateSparseFilmCoverage', 64], ['admitSparseFilmPlan', 1], ['reconstructSparseFilmField', 64],
    ['validateSparseFilmField', 1], ['publishSparseFilmField', 64],
  ];
  const extract = (name) => {
    const start = body.search(new RegExp(`@compute @workgroup_size\\(\\d+\\)\\s*fn ${name}\\(`));
    assert.ok(start >= 0, name);
    const rest = body.slice(start);
    const next = rest.slice(1).search(/@compute @workgroup_size/);
    return next < 0 ? rest : rest.slice(0, next + 1);
  };
  for (const [name, wg] of stages) {
    assert.match(extract(name), new RegExp(`@compute @workgroup_size\\(${wg}\\)\\s*fn ${name}\\(`));
  }
  const prepare = extract('prepareSparseFilmField');
  const tiles = extract('validateSparseFilmTiles');
  const coverage = extract('validateSparseFilmCoverage');
  const admit = extract('admitSparseFilmPlan');
  const reconstruct = extract('reconstructSparseFilmField');
  const validate = extract('validateSparseFilmField');
  const publish = extract('publishSparseFilmField');
  assert.match(prepare, /let filmCount = sfPlan\[3\]/);
  assert.match(prepare, /sfCandidate\[0\] = 4u/);
  assert.match(prepare, /sfPlan\[7\] != 2u/);
  assert.match(prepare, /sfVessel/);
  assert.match(prepare, /sf\.budget\.[xy]/);
  assert.ok(!/\bfoundPairs\b/.test(prepare));
  assert.ok(!/sf_find_tile\(/.test(prepare));
  assert.ok(!/sf_sorted\(/.test(prepare));
  assert.ok(!/sfSupportPlanarRange\(/.test(prepare));
  assert.match(tiles, /sf_sorted\(/);
  assert.match(tiles, /start >= end \|\| end > refs/);
  assert.match(tiles, /p >= filmCount \|\| \(r > start && p <= previousParticle\)/);
  assert.match(tiles, /sf_local_ok\(/);
  assert.match(coverage, /sfSupportPlanarRange\(/);
  assert.match(coverage, /sf_find_tile\(/);
  assert.match(coverage, /sf_csr_contains\(/);
  assert.match(coverage, /atomicAdd\(&sfStatus\[1\]/);
  assert.match(admit, /atomicLoad\(&sfStatus\[1\]\)/);
  assert.match(admit, /sfPlan\[2\]/);
  assert.match(admit, /atomicStore\(&sfStatus\[1\], 0u\)/);
  assert.match(reconstruct, /atomicAdd\(&sfStatus\[1\], 1u\)/);
  assert.match(validate, /atomicLoad\(&sfStatus\[1\]\) != sfCandidate\[2\]/);
  assert.match(publish, /sfPublished\[i\] = sfFrozen\[i\]/);
  assert.match(publish, /sf\.budget\.z/);
  assert.equal((source.match(/fn sfSupportPlanarRange\(/g) ?? []).length, 1);
  assert.equal((source.match(/fn surface_outward_sum\(/g) ?? []).length, 1);
  assert.ok(!/\bfn enumerateSparseSupport\b/.test(source));
  assert.throws(() => assembleSparseLiquidFilm('fn filmWideAdd(){}', core, support, surface), /redefine/);
  assert.throws(() => assembleSparseLiquidFilm(body, core + core, support, surface), /unique/);
  assert.throws(() => assembleSparseLiquidFilm(body, core), TypeError);
});

test('raw field encoder snapshots publication and orders all eight stages without queue work', async () => {
  const m = mock(), gpu = await createSparseLiquidFilmGpu(m.device, '// source', options());
  const result = gpu.encode(m.encoder, m.input);
  assert.deepEqual(m.ops.slice(1).map(x => x.entry), ['clearSparseFilmField', 'prepareSparseFilmField',
    'validateSparseFilmTiles', 'validateSparseFilmCoverage', 'admitSparseFilmPlan',
    'reconstructSparseFilmField', 'validateSparseFilmField', 'publishSparseFilmField']);
  assert.equal(m.layouts[0].entries.filter(e => e.buffer.type !== 'uniform').length, 8);
  assert.equal(m.ops[0].copy[0], result.field);
  assert.equal(m.ops[0].copy[4], gpu.byteLength);
  assert.equal(result.uniforms.length, 1);
  assert.equal(result.uniforms[0].size, 48);
  assert.deepEqual(m.ops.slice(1).map(x => x.groups), [17, 1, 1, 1, 1, 16, 1, 17]);
  assert.deepEqual([...new Uint32Array(result.uniforms[0].memory).slice(0, 4)], [8, 16, 8, 1024]);
  result.uniforms.forEach(b => b.destroy()); gpu.destroy(); gpu.destroy();
  assert.ok(m.buffers.every(b => b.destroyed)); assert.throws(() => gpu.field, /destroyed/);
});

test('empty assembled source and missing encoder reject without queue work', async () => {
  const m = mock();
  await assert.rejects(createSparseLiquidFilmGpu(m.device, '  ', options()), TypeError);
  const gpu = await createSparseLiquidFilmGpu(m.device, '// source', options());
  assert.throws(() => gpu.encode({}, m.input), TypeError);
  assert.equal(m.ops.length, 0); gpu.destroy();
});

test('external input bounds and aliases reject before any encode command', async () => {
  const m = mock(), gpu = await createSparseLiquidFilmGpu(m.device, '// source', options());
  const count = m.buffers.length;
  for (const change of [{ deposits: null }, { vessel: { size: 32, usage: 128 } },
    { planStatus: m.input.deposits }, { plan: { size: 16, usage: 128 } },
    { deposits: gpu.field }, { deposits: { size: 16, usage: 4 } }]) {
    assert.throws(() => gpu.encode(m.encoder, { ...m.input, ...change }), RangeError);
  }
  assert.equal(m.ops.length, 0); assert.equal(m.buffers.length, count); gpu.destroy();
});

test('large deposit allocation binds only capacity records', async () => {
  const m = mock(), gpu = await createSparseLiquidFilmGpu(m.device, '// source', options());
  const result = gpu.encode(m.encoder, { ...m.input, deposits: { size: 256 * 1024 * 1024, usage: 128 } });
  for (const op of m.ops.slice(1)) assert.equal(op.group.entries[1].resource.size, 8 * 16);
  result.uniforms.forEach(b => b.destroy()); gpu.destroy();
});

test('mismatched planner capacities, metrics and non-planar layout encode no commands', async () => {
  const m = mock(), gpu = await createSparseLiquidFilmGpu(m.device, '// source', options()), before = m.buffers.length;
  for (const change of [{ tileCapacity: 16 }, { referenceCapacity: 32 }, { pitch: .016 },
    { supportRadius: .032 }, { tileCells: 4 }, { planarFilm: false }]) {
    assert.throws(() => gpu.encode(m.encoder, { ...m.input,
      plan: { size: 4096, usage: 128 }, planParameters: { ...m.input.planParameters, ...change } }), /ABI mismatch/);
  }
  assert.throws(() => gpu.encode(m.encoder, { ...m.input, planParameters: undefined }), RangeError);
  assert.equal(m.ops.length, 0); assert.equal(m.buffers.length, before); gpu.destroy();
});

test('allocation OOM rejects owner after compile, balances scopes and destroys outputs', async () => {
  const m = mock();
  m.device.popErrorScope = async () => {
    const kind = m.scopes.pop();
    return kind === 'out-of-memory' && m.buffers.length ? { message: 'allocation OOM' } : null;
  };
  await assert.rejects(createSparseLiquidFilmGpu(m.device, '// source', options()), /allocation OOM/);
  assert.equal(m.scopes.length, 0); assert.equal(m.buffers.length, 4);
  assert.ok(m.buffers.every(b => b.destroyed));
});

test('pipeline failures clean with no persistent buffers; validation scope cleans allocations', async () => {
  const pipeline = mock();
  pipeline.device.createComputePipelineAsync = async () => { throw Error('pipeline failed'); };
  await assert.rejects(createSparseLiquidFilmGpu(pipeline.device, '// source', options()), /failed/);
  assert.equal(pipeline.buffers.length, 0); assert.equal(pipeline.scopes.length, 0);
  const scoped = mock();
  scoped.device.popErrorScope = async () => {
    scoped.scopes.pop();
    return scoped.buffers.length ? { message: 'scope failed' } : null;
  };
  await assert.rejects(createSparseLiquidFilmGpu(scoped.device, '// source', options()), /failed/);
  assert.ok(scoped.buffers.every(b => b.destroyed));
});

test('descriptor and mid-encode failures destroy immutable uniforms', async () => {
  for (const kind of ['descriptor', 'encode']) {
    const m = mock(), gpu = await createSparseLiquidFilmGpu(m.device, '// source', options()), before = m.buffers.length;
    if (kind === 'descriptor') m.device.createBindGroup = () => { throw Error('descriptor failed'); };
    else m.encoder.beginComputePass = () => { throw Error('encode failed'); };
    assert.throws(() => gpu.encode(m.encoder, m.input), /failed/);
    assert.ok(m.buffers.slice(before).every(b => b.destroyed));
    assert.equal(m.ops.length, kind === 'descriptor' ? 0 : 1); gpu.destroy();
  }
});

test('failed owner destruction is reported and retryable after owner death', async () => {
  const m=mock(),gpu=await createSparseLiquidFilmGpu(m.device,'// source',options());
  const buffer=m.buffers[0],release=buffer.destroy;let attempts=0;
  buffer.destroy=function(){if(++attempts===1)throw Error('transient destroy');release.call(this);};
  assert.throws(()=>gpu.destroy(),AggregateError);
  assert.throws(()=>gpu.field,/destroyed/);
  gpu.destroy();assert.equal(attempts,2);assert.ok(m.buffers.every(b=>b.destroyed));
});
