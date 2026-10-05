import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createLiquidBoundaryKickGpu,
  packBoundaryKickParameters,
  LiquidBoundaryKickGpuAbi,
} from '../rhi/liquid-boundary-kick-gpu.mjs';
import { specializeImplicitFloorKick } from '../engine/water/implicit-floor-kick-source.mjs';
import {
  IMPLICIT_FLOOR_MAX_FLUID,
  IMPLICIT_FLOOR_MAX_REAL,
  IMPLICIT_FLOOR_SLOTS,
} from '../engine/water/implicit-floor-parameters.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const source = readFileSync(new URL('../shaders/compute/liquid-boundary-kick.wgsl', import.meta.url), 'utf8');
const external = (size, usage = USAGE.STORAGE) => ({ size, usage });

function mock(failure) {
  const buffers = [], layouts = [], groups = [], passes = [];
  let depth = 0;
  const device = {
    pushErrorScope() { depth++; },
    async popErrorScope() { depth--; return failure === 'scope' ? { message: 'scope failed' } : null; },
    createBindGroupLayout(d) { layouts.push(d); return d; },
    createPipelineLayout(d) { return d; },
    createShaderModule(d) { assert.match(d.code, /kickBoundaryForce/); return d; },
    async createComputePipelineAsync(d) {
      if (failure === 'pipeline') throw Error('pipeline failed');
      return d.compute.entryPoint;
    },
    createBuffer(d) {
      if (failure === 'allocation') throw Error('allocation failed');
      const memory = new ArrayBuffer(d.size);
      const b = { ...d, memory, destroyed: false, getMappedRange: () => memory,
        unmap() { this.mappedAtCreation = false; }, destroy() { this.destroyed = true; } };
      buffers.push(b); return b;
    },
    createBindGroup(d) { groups.push(d); return d; },
    queue: { submit() { throw Error('must not submit'); }, writeBuffer() { throw Error('must not upload'); } },
  };
  const encoder = { beginComputePass(d) {
    const record = { name: d.label }; passes.push(record);
    return { setPipeline(p) { record.pipeline = p; }, setBindGroup(i, g) { record.group = g; },
      dispatchWorkgroups(n) { record.n = n; }, end() {} };
  } };
  return { device, encoder, buffers, layouts, groups, passes, depth: () => depth };
}

const csrInputs = (capacity = 4, countF = 2, countB = 1) => ({
  countF, countB, dt: 1 / 120, mass: .000512,
  positions: external(capacity * 16), velocities: external(capacity * 16),
  forces: external(capacity * 16), status: external(16),
  offsets: external((capacity + 1) * 4), frameStatus: external(16),
});

const implicitInputs = (capacity = 4, countF = 2, countB = 1) => {
  const { offsets: _omit, ...rest } = csrInputs(capacity, countF, countB);
  return rest;
};

function numericalBody(code) {
  const start = code.indexOf('var delta = force.xyz / mass;');
  const end = code.indexOf('fn publishBoundaryKick');
  assert.ok(start >= 0 && end > start);
  return code.slice(start, end);
}

test('specializeImplicitFloorKick keeps numerical kick body and swaps CSR status for n*729', () => {
  assert.equal(IMPLICIT_FLOOR_SLOTS, 729);
  assert.equal(IMPLICIT_FLOOR_MAX_FLUID, 512);
  assert.equal(IMPLICIT_FLOOR_MAX_REAL, 2048);
  assert.match(source, /energyStatus\[2\] != offsets\[n\]/);
  assert.match(source, /@group\(0\) @binding\(5\) var<storage, read> offsets/);
  const specialized = specializeImplicitFloorKick(source);
  assert.equal(numericalBody(specialized), numericalBody(source.replaceAll('\r\n', '\n')));
  assert.match(specialized, new RegExp(`energyStatus\\[2\\] != n \\* ${IMPLICIT_FLOOR_SLOTS}u`));
  assert.match(specialized, new RegExp(`countF > ${IMPLICIT_FLOOR_MAX_FLUID}u`));
  assert.match(specialized, new RegExp(`n > ${IMPLICIT_FLOOR_MAX_REAL}u`));
  assert.match(specialized, new RegExp(`n \\* ${IMPLICIT_FLOOR_SLOTS}u > params\\.control\\.w`));
  assert.doesNotMatch(specialized, /@group\(0\) @binding\(5\) var<storage, read> offsets/);
  assert.doesNotMatch(specialized, /arrayLength\(&offsets\)/);
  assert.doesNotMatch(specialized, /if \(offsets\[0\] != 0u\)/);
  assert.doesNotMatch(specialized, /offsets\[n\] > params\.control\.w/);
  assert.doesNotMatch(specialized, /energyStatus\[2\] != offsets\[n\]/);
  assert.match(specialized, /@group\(0\) @binding\(6\) var<storage, read_write> kicked/);
  assert.match(specialized, /var delta = force\.xyz \/ mass/);
  assert.match(specialized, /force\[axis\] \* \(params\.time\.x \/ mass\)/);
  assert.match(specialized, /atomicOr\(&frameStatus\[0\], 1u\)/);
  assert.match(source, /energyStatus\[2\] != offsets\[n\]/);
});

test('specializeImplicitFloorKick fails closed on missing, duplicate and already-specialized anchors', () => {
  assert.throws(() => specializeImplicitFloorKick(specializeImplicitFloorKick(source)), /already/);
  assert.throws(() => specializeImplicitFloorKick(source.replace(
    '@group(0) @binding(5) var<storage, read> offsets: array<u32>;\n', '')), /anchor/);
  assert.throws(() => specializeImplicitFloorKick(source.replace(
    'if (energyStatus[2] != offsets[n]) { rejectKick(id.x); return; }', 'changed')), /anchor/);
  const dup = source.replace(
    'if (offsets[0] != 0u) { rejectKick(id.x); return; }\n',
    'if (offsets[0] != 0u) { rejectKick(id.x); return; }\n'
    + '  if (offsets[0] != 0u) { rejectKick(id.x); return; }\n');
  assert.throws(() => specializeImplicitFloorKick(dup), /anchor/);
  assert.throws(() => specializeImplicitFloorKick(''), /missing/);
});

test('default CSR kick RHI layout and offsets bind remain unchanged', async () => {
  const m = mock(), gpu = await createLiquidBoundaryKickGpu(m.device, source, { capacity: 4 });
  assert.equal(LiquidBoundaryKickGpuAbi.UNIFORM_BYTES, 32);
  assert.equal(m.layouts[0].entries.length, 9);
  assert.deepEqual(m.layouts[0].entries.map(e => e.binding), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(m.layouts[0].entries[5].buffer.minBindingSize, 4);
  assert.deepEqual(m.layouts[0].entries.map(e => e.buffer.type), [
    'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
    'read-only-storage', 'read-only-storage', 'storage', 'storage', 'storage',
  ]);
  const a = csrInputs(), first = gpu.encode(m.encoder, a);
  assert.deepEqual([...new Uint32Array(first.uniforms[0].memory)],
    [...packBoundaryKickParameters(2, 1, 4, 1 / 120, .000512)]);
  assert.equal(m.groups[0].entries[5].binding, 5);
  assert.equal(m.groups[0].entries[5].resource.size, (2 + 1 + 1) * 4);
  assert.equal(m.passes.length, 2);
  gpu.destroy();
});

test('implicitFloorProof omits binding5, rejects offsets, and keeps encode ABI without CSR', async () => {
  const moduleCodes = [];
  const m = mock();
  const originalCreate = m.device.createShaderModule;
  m.device.createShaderModule = d => { moduleCodes.push(d.code); return originalCreate(d); };
  const gpu = await createLiquidBoundaryKickGpu(m.device, source, {
    capacity: 4, implicitFloorProof: true,
  });
  assert.equal(m.layouts[0].entries.length, 8);
  assert.deepEqual(m.layouts[0].entries.map(e => e.binding), [0, 1, 2, 3, 4, 6, 7, 8]);
  assert.ok(!m.layouts[0].entries.some(e => e.binding === 5));
  assert.deepEqual(m.layouts[0].entries.map(e => e.buffer.type), [
    'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
    'read-only-storage', 'storage', 'storage', 'storage',
  ]);
  assert.equal(moduleCodes.length, 1);
  assert.doesNotMatch(moduleCodes[0], /@group\(0\) @binding\(5\) var<storage, read> offsets/);
  assert.match(moduleCodes[0], new RegExp(`n \\* ${IMPLICIT_FLOOR_SLOTS}u`));
  const encoded = gpu.encode(m.encoder, implicitInputs());
  assert.deepEqual(m.groups[0].entries.map(e => e.binding), [0, 1, 2, 3, 4, 6, 7, 8]);
  assert.ok(!m.groups[0].entries.some(e => e.binding === 5));
  assert.ok(m.groups[0].entries.every(e => e.resource.size === undefined));
  assert.equal(encoded.velocities, gpu.velocities);
  assert.equal(m.passes[0].name, 'kickBoundaryForce');
  assert.equal(m.passes[1].name, 'publishBoundaryKick');
  assert.throws(() => gpu.encode(m.encoder, {
    ...implicitInputs(), offsets: external(8),
  }), /offsets/);
  const before = m.buffers.length;
  assert.throws(() => gpu.encode(m.encoder, {
    ...implicitInputs(), offsets: null,
  }), /offsets/);
  assert.equal(m.buffers.length, before);
  gpu.destroy();
});
test('both dynamicCounts and implicitFloorProof reject before allocation', async () => {
  const m = mock();
  await assert.rejects(createLiquidBoundaryKickGpu(m.device, source, {
    capacity: 4, dynamicCounts: true, implicitFloorProof: true,
  }), /incompatible/);
  assert.equal(m.buffers.length, 0);
  assert.equal(m.layouts.length, 0);
  assert.equal(m.depth(), 0);
});

test('implicitFloorProof capacity, alias, count and config validation', async () => {
  await assert.rejects(createLiquidBoundaryKickGpu(mock().device, source, {
    capacity: IMPLICIT_FLOOR_MAX_REAL + 1, implicitFloorProof: true,
  }), /capacity/);
  await assert.rejects(createLiquidBoundaryKickGpu(mock().device, source, {
    capacity: 4, implicitFloorProof: 'true',
  }), /implicitFloorProof/);
  const m = mock();
  const gpu = await createLiquidBoundaryKickGpu(m.device, source, {
    capacity: 4, implicitFloorProof: true,
  });
  for (const mutate of [
    a => { a.positions = external(16); },
    a => { a.velocities = gpu.velocities; },
    a => { a.forces = a.positions; },
    a => { a.positions.usage = 0; },
    a => { a.status.size = 32; },
    a => { a.countB = 5; },
    a => { a.dt = -1; },
    a => { a.mass = 0; },
    a => { a.maxEdges = 0; },
    a => { a.offsets = external(20); },
    a => { a.countSnapshot = { buffer: external(16), countF: 1, boundaryCapacity: 2 }; },
  ]) {
    const a = implicitInputs(); mutate(a); const count = m.buffers.length;
    assert.throws(() => gpu.encode(m.encoder, a)); assert.equal(m.buffers.length, count);
  }
  assert.throws(() => gpu.encode(null, implicitInputs()), /encoder/);
  assert.equal(m.passes.length, 0);
  const ok = gpu.encode(m.encoder, implicitInputs());
  assert.equal(ok.uniforms.length, 1);
  gpu.destroy();
  assert.throws(() => gpu.encode(m.encoder, implicitInputs()), /destroyed/);
});
