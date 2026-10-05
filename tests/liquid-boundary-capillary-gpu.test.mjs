import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOUNDARY_NEIGHBOR_ENTRIES } from '../engine/water/boundary-neighbor-parameters.mjs';
import { packBoundaryKickParameters } from '../rhi/liquid-boundary-kick-gpu.mjs';
import { createLiquidBoundaryCapillaryGpu } from '../rhi/liquid-boundary-capillary-gpu.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const physical = {
  spacing: .008, epsilon: .05, gammaFV: .0728, gammaFB: .031, gammaBV: .092, gammaBF: .047,
};
const sources = {
  floorBoundary: readFileSync(new URL('../shaders/compute/liquid-floor-boundary.wgsl', import.meta.url), 'utf8'),
  implicitFloor: readFileSync(new URL('../shaders/compute/liquid-implicit-floor.wgsl', import.meta.url), 'utf8'),
  contact: readFileSync(new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url), 'utf8'),
  boundaryPose: readFileSync(new URL('../shaders/compute/liquid-boundary-pose.wgsl', import.meta.url), 'utf8'),
  boundaryNeighbors: '// neighbors',
  boundaryEnergy: readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8'),
  boundaryKick: readFileSync(new URL('../shaders/compute/liquid-boundary-kick.wgsl', import.meta.url), 'utf8'),
};

function mock(failure) {
  const buffers = [], groups = [], copies = [], passes = [];
  let depth = 0, groupFails = 0;
  const device = {
    pushErrorScope() { depth++; },
    async popErrorScope() {
      depth--;
      return failure === 'scope' ? { message: 'scope failed' } : null;
    },
    createBindGroupLayout: d => d,
    createPipelineLayout: d => d,
    createShaderModule: d => d,
    async createComputePipelineAsync(d) {
      if (failure === 'pipeline') throw Error('pipeline failed');
      return d.compute.entryPoint;
    },
    createBuffer(d) {
      if (failure === 'allocation' && d.label?.startsWith('boundary capillary combined'))
        throw Error('allocation failed');
      const memory = new ArrayBuffer(d.size);
      const b = {
        ...d, memory, destroyed: false,
        getMappedRange: () => memory,
        unmap() { this.mappedAtCreation = false; },
        destroy() { this.destroyed = true; },
      };
      buffers.push(b);
      return b;
    },
    createBindGroup(d) {
      if (failure === 'kick-group' && d.entries[0]?.resource?.buffer?.size === 32) {
        groupFails++;
        throw Error('kick group failed');
      }
      groups.push(d);
      return d;
    },
    queue: { submit() { throw Error('must not submit'); }, writeBuffer() { throw Error('must not upload'); } },
  };
  const encoder = {
    copyBufferToBuffer(...args) { copies.push(args); },
    beginComputePass(d) {
      const record = { name: d.label };
      passes.push(record);
      return {
        setPipeline(p) { record.pipeline = p; },
        setBindGroup(i, g) { record.group = g; },
        dispatchWorkgroups(n) { record.n = n; },
        end() {},
      };
    },
  };
  return { device, encoder, buffers, groups, copies, passes, depth: () => depth, groupFails: () => groupFails };
}

const settings = (extra = {}) => ({
  fluidCapacity: 4, boundaryCapacity: 2, maxEdges: 100, maxVisits: 64, ...physical, ...extra,
});

test('implicit composer replaces global CSR with local force proof then unchanged mass kick', async () => {
  const m = mock(), anchor = [0, 0];
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, { ...sources, boundaryNeighbors: undefined },
    settings({ weightedVolumes: true, implicitFloor: { floorY: 0, anchorXZ: anchor } }));
  anchor[0] = 100;
  assert.equal(gpu.capacity, 6);
  const a = inputs(2, 1); a.boundary.volumes = external(8);
  const out = gpu.encode(m.encoder, a);
  assert.deepEqual(m.passes.map(p => p.name), ['clearImplicitFloor', 'densityImplicitReal',
    'densityImplicitFloor', 'forceImplicitFloor', 'publishImplicitFloor',
    'kickBoundaryForce', 'publishBoundaryKick']);
  assert.equal(out.neighborStatus, null);
  assert.equal(new Float32Array(out.uniforms[0].memory)[17], 0, 'anchor snapshotted at construction');
  assert.equal(new Uint32Array(out.uniforms[1].memory)[3], 6 * 729);
  assert.deepEqual(m.passes.at(-1).group.entries.map(e => e.binding), [0, 1, 2, 3, 4, 6, 7, 8]);
  assert.ok(!m.buffers.some(b => /neighbor|offset/i.test(b.label ?? '')));
  gpu.destroy();
  assert.ok(m.buffers.filter(b => !out.uniforms.includes(b)).every(b => b.destroyed));
});

test('implicit composer invalid modes and precision reject before GPU allocation', async () => {
  for (const extra of [
    { implicitFloor: null },
    { implicitFloor: { floorY: 0 } },
    { implicitFloor: { floorY: 0 }, weightedVolumes: true, dynamicCounts: true },
    { implicitFloor: { floorY: 0 }, weightedVolumes: true, fluidCapacity: 513 },
    { implicitFloor: { floorY: 4096 }, weightedVolumes: true },
  ]) {
    const m = mock();
    await assert.rejects(createLiquidBoundaryCapillaryGpu(m.device, sources, settings(extra)));
    assert.equal(m.buffers.length, 0); assert.equal(m.depth(), 0);
  }
});

test('implicit scratch destroy failure retains retry and still releases other children', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources,
    settings({ weightedVolumes: true, implicitFloor: { floorY: 0 } }));
  const scratch = m.buffers.find(b => b.label === 'implicit floor real densities');
  const original = scratch.destroy.bind(scratch);
  let fail = true;
  scratch.destroy = () => { if (fail) { fail = false; throw Error('transient destroy'); } original(); };
  assert.throws(() => gpu.destroy(), /retirement/);
  assert.ok(m.buffers.filter(b => b !== scratch).every(b => b.destroyed));
  assert.throws(() => gpu.encode(m.encoder, inputs()), /destroyed/);
  gpu.destroy();
  assert.ok(m.buffers.every(b => b.destroyed));
});

test('implicit failed initialization keeps original cause and exposes cleanup retry', async () => {
  const m = mock('allocation');
  const allocate = m.device.createBuffer;
  let fail = true;
  m.device.createBuffer = d => {
    const b = allocate(d);
    if (d.label === 'implicit floor real densities') {
      const destroy = b.destroy.bind(b);
      b.destroy = () => { if (fail) { fail = false; throw Error('cleanup failed'); } destroy(); };
    }
    return b;
  };
  let failure;
  try { await createLiquidBoundaryCapillaryGpu(m.device, sources,
    settings({ weightedVolumes: true, implicitFloor: { floorY: 0 } })); }
  catch (error) { failure = error; }
  assert.match(failure.message, /allocation failed/);
  assert.equal(typeof failure.retireResources, 'function');
  failure.retireResources();
  assert.ok(m.buffers.every(b => b.destroyed));
});

test('weighted composer snapshots F rest volumes then B weights every encode including changed prefixes', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings({ weightedVolumes: true }));
  const rest = m.buffers.find(b => b.label === 'boundary rest fluid volumes');
  const combined = m.buffers.find(b => b.label === 'boundary combined volumes');
  const s = Math.fround(physical.spacing), expected = Math.fround(Math.fround(s * s) * s);
  assert.deepEqual([...new Float32Array(rest.memory)], [expected, expected, expected, expected]);
  const a = inputs(1, 2); a.boundary.volumes = external(8);
  gpu.encode(m.encoder, a);
  assert.ok(m.copies.some(c => c[0] === rest && c[2] === combined && c[3] === 0 && c[4] === 4));
  assert.ok(m.copies.some(c => c[0] === a.boundary.volumes && c[2] === combined && c[3] === 4 && c[4] === 8));
  const before = m.copies.length;
  a.count = 3; a.boundary.count = 1;
  gpu.encode(m.encoder, a);
  assert.ok(m.copies.slice(before).some(c => c[0] === rest && c[2] === combined && c[4] === 12));
  assert.ok(m.groups.filter(g => g.entries.some(e => e.binding === 9)).every(g => g.entries.find(e => e.binding === 9).resource.buffer === combined));
  gpu.destroy();
  assert.equal(rest.destroyed, true); assert.equal(combined.destroyed, true);
});

test('rigid pose schedules before neighbors and uses private posed B, never authored input copies', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings({ poseFromVessel: true }));
  const a = inputs();
  a.vessel = external(48, USAGE.STORAGE);
  a.boundary.bodyCount = 1;
  a.boundary.positions.usage = USAGE.STORAGE;
  const out = gpu.encode(m.encoder, a);
  const posed = m.buffers.find(b => b.label === 'boundary posed samples');
  assert.equal(m.passes[0].name, 'poseBoundarySamples');
  assert.equal(m.passes[0].group.entries[2].resource.buffer, a.vessel);
  assert.equal(m.passes[0].group.entries[4].resource.buffer, a.frameStatus);
  assert.ok(m.copies.some(c => c[0] === posed && c[3] === 48 && c[4] === 16));
  assert.ok(!m.copies.some(c => c[0] === a.boundary.positions));
  assert.deepEqual([...new Uint32Array(out.uniforms[0].memory)], [1, 1, 2, 0]);
  assert.equal(out.uniforms[0].destroyed, false);
  gpu.destroy();
  assert.equal(posed.destroyed, true);
  assert.equal(out.uniforms[0].destroyed, false, 'caller retires uniforms only after submission fence');
});

test('pose metadata and aliases reject before commands, including empty-capacity dummy sample', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings({ poseFromVessel: true, boundaryCapacity: 0 }));
  for (const mutate of [
    a => { a.boundary.bodyCount = 1; },
    a => { delete a.boundary.bodyCount; },
    a => { a.vessel = a.frameStatus; },
    a => { a.boundary.positions = undefined; },
  ]) {
    const a = { ...inputs(0, 0), vessel: external(48), boundary: { count: 0, bodyCount: 0, positions: external(16) } };
    mutate(a);
    const before = [m.buffers.length, m.copies.length, m.passes.length];
    assert.throws(() => gpu.encode(m.encoder, a));
    assert.deepEqual([m.buffers.length, m.copies.length, m.passes.length], before);
  }
  gpu.encode(m.encoder, { ...inputs(0, 0), vessel: external(48), boundary: { count: 0, bodyCount: 0, positions: external(16) } });
  assert.equal(m.passes[0].n, 1);
  gpu.destroy();
});

test('downstream failure retires pose uniforms as well as neighbor uniforms', async () => {
  const m = mock('kick-group');
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings({ poseFromVessel: true }));
  const a = inputs(); a.vessel = external(48); a.boundary.bodyCount = 1;
  assert.throws(() => gpu.encode(m.encoder, a), /kick group failed/);
  assert.ok(m.buffers.filter(b => b.usage === USAGE.UNIFORM).every(b => b.destroyed));
  gpu.destroy();
});

function external(size, usage = USAGE.STORAGE | USAGE.COPY_SRC) {
  return { size, usage };
}

function inputs(count = 3, countB = 1) {
  return {
    positions: external(4 * 16),
    velocities: external(4 * 16),
    count,
    dt: 1 / 120,
    mass: .000512,
    frameStatus: { size: 16, usage: USAGE.STORAGE },
    boundary: { positions: external(2 * 16), count: countB },
  };
}

test('schedule snapshots F then B, freeze, neighbors, energy N, kick; mass is kick-only', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings());
  assert.equal(gpu.capacity, 8);
  const combinedP = m.buffers.find(b => b.label === 'boundary capillary combined positions');
  const combinedV = m.buffers.find(b => b.label === 'boundary capillary combined velocities');
  const published = m.buffers.find(b => b.label === 'boundary capillary published force N');
  const frozen = m.buffers.find(b => b.label === 'boundary capillary frozen force N');
  assert.equal(combinedP.usage, USAGE.STORAGE | USAGE.COPY_SRC | USAGE.COPY_DST);
  assert.equal(combinedP.size, 8 * 16);
  const a = inputs(), before = m.buffers.length;
  const out = gpu.encode(m.encoder, a);
  a.mass = 9;
  a.count = 0;
  assert.equal(out.countF, 3);
  assert.equal(out.countB, 1);
  assert.equal(out.velocities, gpu.velocities);
  assert.equal(out.forces, published);
  assert.equal(out.status, m.buffers.find(b => b.label === 'boundary energy status'));
  assert.equal(out.neighborStatus, m.buffers.find(b => b.label === 'boundary neighbor status'));
  assert.deepEqual(m.copies[0], [published, 0, frozen, 0, 8 * 16]);
  assert.deepEqual(m.copies[1], [a.positions, 0, combinedP, 0, 48]);
  assert.deepEqual(m.copies[2], [a.boundary.positions, 0, combinedP, 48, 16]);
  assert.deepEqual(m.copies[3], [a.velocities, 0, combinedV, 0, 48]);
  const names = m.passes.map(p => p.name);
  const collapsed = names.filter((n, i) => n !== 'sortBoundaryNeighbors' || names[i - 1] !== n);
  assert.deepEqual(collapsed.slice(0, BOUNDARY_NEIGHBOR_ENTRIES.length), [...BOUNDARY_NEIGHBOR_ENTRIES]);
  assert.deepEqual(collapsed.slice(-6), [
    'clearSurfaceTension', 'densitySurfaceTension', 'forceSurfaceTension', 'publishSurfaceTension',
    'kickBoundaryForce', 'publishBoundaryKick',
  ]);
  const kickUniform = out.uniforms.find(u => u.size === 32);
  const energyUniform = out.uniforms.filter(u => u.size === 64).at(-1);
  assert.deepEqual([...new Uint32Array(kickUniform.memory)],
    [...packBoundaryKickParameters(3, 1, 8, 1 / 120, .000512, 100)]);
  assert.equal(new Float32Array(kickUniform.memory)[5], Math.fround(.000512));
  assert.deepEqual([...new Uint32Array(energyUniform.memory).slice(0, 4)], [3, 1, 100, 0]);
  assert.equal(new Float32Array(energyUniform.memory)[4], Math.fround(.008));
  const offsets = m.buffers.find(b => b.label === 'boundary private offsets');
  const energyGroup = m.groups.find(g => g.entries.length === 9 && g.entries[7]?.resource?.size === 20);
  const kickGroup = m.groups.find(g => g.entries[0].resource.buffer.size === 32);
  assert.equal(energyGroup.entries[7].resource.buffer, offsets);
  assert.equal(kickGroup.entries[4].resource.buffer, out.status);
  assert.equal(kickGroup.entries[5].resource.buffer, offsets);
  assert.equal(kickGroup.entries[5].resource.size, 20);
  assert.equal(m.buffers.length, before + out.uniforms.length);
  assert.throws(() => m.device.queue.submit([]), /must not submit/);
  gpu.destroy();
});

test('pause dt0 and full-capacity velocity snapshot still schedule without submitting', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings());
  const combinedV = m.buffers.find(b => b.label === 'boundary capillary combined velocities');
  const paused = gpu.encode(m.encoder, { ...inputs(4, 0), dt: 0 });
  assert.equal(new Float32Array(paused.uniforms.find(u => u.size === 32).memory)[4], 0);
  assert.equal(paused.countF, 4);
  assert.equal(paused.countB, 0);
  assert.ok(m.copies.some(c => c[2] === combinedV && c[4] === 64));
  assert.ok(m.passes.some(p => p.name === 'publishBoundaryKick'));
  const second = gpu.encode(m.encoder, inputs());
  assert.notEqual(paused.uniforms[0], second.uniforms[0]);
  assert.equal(m.depth(), 0);
  gpu.destroy(); gpu.destroy();
  assert.throws(() => gpu.encode(m.encoder, inputs()), /destroyed/);
  assert.throws(() => gpu.velocities, /destroyed/);
});

test('aliases and invalid counts reject before copies, uniforms or child encodes', async () => {
  const m = mock();
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings());
  const combinedP = m.buffers.find(b => b.label === 'boundary capillary combined positions');
  for (const mutate of [
    a => { a.count = 5; },
    a => { a.count = -1; },
    a => { a.boundary.count = 3; },
    a => { a.boundary.count = 1.2; },
    a => { a.positions = external(16); },
    a => { a.velocities = gpu.velocities; },
    a => { a.positions = combinedP; },
    a => { a.positions.usage = USAGE.STORAGE; },
    a => { a.mass = 0; },
    a => { a.dt = -1; },
    a => { a.frameStatus = a.positions; },
    a => { a.boundary.positions = a.positions; },
  ]) {
    const a = inputs(); mutate(a);
    const buffers = m.buffers.length, copies = m.copies.length, passes = m.passes.length;
    assert.throws(() => gpu.encode(m.encoder, a));
    assert.equal(m.buffers.length, buffers);
    assert.equal(m.copies.length, copies);
    assert.equal(m.passes.length, passes);
  }
  assert.throws(() => gpu.encode(null, inputs()), /encoder/);
  gpu.destroy();
});

test('encoding error after neighbor uniforms destroys them; caller must discard encoder', async () => {
  const m = mock('kick-group');
  const gpu = await createLiquidBoundaryCapillaryGpu(m.device, sources, settings());
  const before = m.buffers.filter(b => b.usage === USAGE.UNIFORM).length;
  assert.throws(() => gpu.encode(m.encoder, inputs()), /kick group failed/);
  assert.ok(m.groupFails() >= 1);
  assert.ok(m.copies.length > 0);
  const created = m.buffers.filter(b => b.usage === USAGE.UNIFORM).slice(before);
  assert.ok(created.length > 0);
  assert.ok(created.every(b => b.destroyed));
  gpu.destroy();
});

test('create failures release children; capacity and source guards stay closed', async () => {
  for (const failure of ['pipeline', 'scope', 'allocation']) {
    const m = mock(failure);
    await assert.rejects(createLiquidBoundaryCapillaryGpu(m.device, sources, settings()), /failed/);
    assert.equal(m.depth(), 0);
    assert.ok(m.buffers.every(b => b.destroyed));
  }
  await assert.rejects(createLiquidBoundaryCapillaryGpu(mock().device, sources, {
    ...settings(), fluidCapacity: 0,
  }), /fluidCapacity/);
  await assert.rejects(createLiquidBoundaryCapillaryGpu(mock().device, sources, {
    ...settings(), boundaryCapacity: -1,
  }), /boundaryCapacity/);
  await assert.rejects(createLiquidBoundaryCapillaryGpu(mock().device, sources, {
    ...settings(), fluidCapacity: 65536, boundaryCapacity: 1,
  }), /combined/);
  await assert.rejects(createLiquidBoundaryCapillaryGpu(mock().device, {
    ...sources, boundaryKick: '   ',
  }, settings()), /WGSL/);
});
