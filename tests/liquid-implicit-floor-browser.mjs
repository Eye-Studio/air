import { createLiquidImplicitFloorGpu } from '../rhi/liquid-implicit-floor-gpu.mjs';
import { createLiquidFloorBoundaryGpu } from '../rhi/liquid-floor-boundary-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassBoundaryQuadrature } from '../engine/water/glass-boundary-quadrature.mjs';
import { buildBoundaryEnergyNeighborhood } from '../engine/water/boundary-energy-neighborhood.mjs';
import { boundaryEnergyCsrReference } from './boundary-energy-csr-reference.mjs';
import { createLiquidBoundaryKickGpu } from '../rhi/liquid-boundary-kick-gpu.mjs';

const report = { kind: 'implicit-finite-floor-gpu-v1', cases: [], errors: [], passed: false };
const show = () => { document.querySelector('#results').textContent = JSON.stringify(report, null, 2); };
const assert = (condition, message) => { if (!condition) throw Error(message); };
const physical = { spacing: .008, epsilon: .05, gammaFV: .072, gammaFB: .031,
  gammaBV: .092, gammaBF: .047, floorY: 0 };
const s = Math.fround(physical.spacing), volume = Math.fround(Math.fround(s * s) * s);
async function read(device, source, size = source.size) {
  const target = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const encoder = device.createCommandEncoder(); encoder.copyBufferToBuffer(source, 0, target, 0, size);
    device.queue.submit([encoder.finish()]); await target.mapAsync(GPUMapMode.READ);
    const bytes = target.getMappedRange().slice(0); target.unmap(); return bytes;
  } finally { target.destroy(); }
}
async function explicitFloor(device, source, fluid, p) {
  const count = fluid.length / 4;
  if (!count) return { positions: new Float32Array(), volumes: new Float32Array(), count: 0 };
  const floor = await createLiquidFloorBoundaryGpu(device, source, {
    fluidCapacity: count, spacing: p.spacing, floorY: p.floorY, anchorXZ: p.anchorXZ, sampleCapacity: 65536,
  });
  const positions = device.createBuffer({ size: fluid.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(positions, 0, fluid);
  let uniforms = [];
  try {
    const encoder = device.createCommandEncoder(); uniforms = floor.encode(encoder, positions, count).uniforms;
    device.queue.submit([encoder.finish()]);
    const status = new Uint32Array(await read(device, floor.status, 16));
    assert(status[0] === 0, `explicit floor rejected: ${[...status]}`);
    const n = status[2];
    return { positions: n ? new Float32Array(await read(device, floor.positions, n * 16)) : new Float32Array(),
      volumes: n ? new Float32Array(await read(device, floor.volumes, n * 4)) : new Float32Array(), count: n };
  } finally { await device.queue.onSubmittedWorkDone(); uniforms.forEach(b => b.destroy()); floor.destroy(); positions.destroy(); }
}
async function run() {
  let device, owner, kick;
  const owned = [];
  try {
    const adapter = await navigator.gpu?.requestAdapter(); assert(adapter, 'WebGPU unavailable');
    device = await adapter.requestDevice();
    device.addEventListener('uncapturederror', event => { report.errors.push(event.error.message); show(); });
    const files = { boundaryEnergy: 'liquid-surface-energy-boundary', floorBoundary: 'liquid-floor-boundary',
      implicitFloor: 'liquid-implicit-floor', boundaryKick: 'liquid-boundary-kick' };
    const sources = {};
    report.shaderHashes = {};
    for (const [key, file] of Object.entries(files)) {
      const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
      assert(response.ok, `HTTP ${file}`); sources[key] = await response.text();
      report.shaderHashes[key] = [...new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(sources[key].replaceAll('\r\n', '\n'))))]
        .map(value => value.toString(16).padStart(2, '0')).join('');
    }
    const scene = createGlassLiquidScene(), quad = createGlassBoundaryQuadrature(scene.vessel);
    const capacity = scene.count + quad.sampleCount;
    owner = await createLiquidImplicitFloorGpu(device, sources, { capacity });
    kick = await createLiquidBoundaryKickGpu(device, sources.boundaryKick, { capacity, implicitFloorProof: true });
    const allocate = size => {
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      owned.push(buffer); return buffer;
    };
    const positions = allocate(capacity * 16), volumes = allocate(capacity * 4);
    const published = allocate(capacity * 16), frozen = allocate(capacity * 16);
    const velocities = allocate(capacity * 16), frameStatus = allocate(16);
    const scattered = new Float32Array(64 * 4);
    for (let i = 0; i < 64; i++) scattered.set([i * 32 * s, 0, 0, 1], i * 4);
    const fixtures = [
      { name: 'weighted glass near floor', F: Float32Array.of(0, .024, 0, 1), B: Float32Array.of(.004, .006, .004, 1), vf: [.7 * volume], vb: [.25 * volume] },
      { name: 'fractional anchors', F: Float32Array.of(.005, .034, -.006, 1), B: Float32Array.of(.009, .014, -.002, 1), p: { floorY: .0105, anchorXZ: [.0017, -.0023] } },
      { name: 'rounded 100-meter anchor', F: Float32Array.of(100.005, .024, 100.005, 1), B: Float32Array.of(100.009, .006, 100.009, 1), p: { anchorXZ: [100, 100] } },
      { name: 'outward numerical halo edge', F: Float32Array.of(.004, .044, .004, 1), B: Float32Array.of(.004, .004, .004, 1) },
      { name: 'far glass does not acquire floor force', F: Float32Array.of(0, .009, 0, 1), B: Float32Array.of(0, .7, 0, 1) },
      { name: 'dry glass pair', F: new Float32Array(), B: Float32Array.of(0, .01, 0, 1, .009, .01, 0, 1) },
      { name: 'actual 483 fluid and 631 glass', F: scene.positions, B: quad.positions, vb: quad.volumes, p: { floorY: scene.floorY } },
      { name: '64 spills beyond old floor reserve', F: scattered, B: new Float32Array(), reserve: 16384 },
      { name: 'inactive NaN tails ignored', F: Float32Array.of(0, .009, 0, 1), B: new Float32Array(), poisonTail: true },
      { name: 'empty preserves publication', F: new Float32Array(), B: new Float32Array() },
      { name: 'active NaN restores entire frozen publication', F: Float32Array.of(NaN, .009, 0, 1), B: new Float32Array(), reject: true },
      { name: 'zero real volume restores frozen publication', F: Float32Array.of(0, .009, 0, 1), B: new Float32Array(), vf: [0], reject: true },
      { name: 'unsafe real frame precision rejected', F: Float32Array.of(4096, .009, 0, 1), B: new Float32Array(), reject: true },
      { name: 'distinct subnormal separation rejected', F: Float32Array.of(0, .009, 0, 1), B: Float32Array.of(1e-24, .009, 0, 1), reject: true },
      { name: 'healthy after rejected query', F: Float32Array.of(0, .009, 0, 1), B: new Float32Array() },
    ];
    for (const fixture of fixtures) {
      const p = { ...physical, ...fixture.p };
      const nF = fixture.F.length / 4, nB = fixture.B.length / 4, n = nF + nB;
      const packed = new Float32Array(capacity * 4).fill(fixture.poisonTail ? NaN : 0);
      packed.set(fixture.F); packed.set(fixture.B, fixture.F.length);
      const weights = new Float32Array(capacity).fill(fixture.poisonTail ? NaN : volume);
      weights.set(fixture.vf ?? new Float32Array(nF).fill(volume));
      weights.set(fixture.vb ?? new Float32Array(nB).fill(volume), nF);
      const before = new Float32Array(capacity * 4).fill(7), fallback = new Float32Array(capacity * 4).fill(11);
      device.queue.writeBuffer(positions, 0, packed); device.queue.writeBuffer(volumes, 0, weights);
      device.queue.writeBuffer(published, 0, before); device.queue.writeBuffer(frozen, 0, fallback);
      const start = performance.now(), encoder = device.createCommandEncoder();
      const encoded = owner.encode(encoder, { physical: p, countF: nF, countB: nB, positions, volumes, published, frozen });
      let status, actual, wallMs;
      try {
        device.queue.submit([encoder.finish()]);
        status = new Uint32Array(await read(device, owner.status, 16));
        actual = new Float32Array(await read(device, published)); wallMs = performance.now() - start;
      } finally { await device.queue.onSubmittedWorkDone(); encoded.uniforms.forEach(b => b.destroy()); }
      let floorCount = 0, maxError = 0;
      if (fixture.reject) {
        assert(status[0] !== 0, `${fixture.name}: rejection missing`);
        assert(actual.every((v, i) => v === fallback[i]), `${fixture.name}: rollback mismatch`);
      } else {
        assert(status[0] === 0 && status[1] === n && status[2] === n * 729 && status[3] === n,
          `${fixture.name}: bad status ${[...status]}`);
        assert(actual.slice(n * 4).every(v => v === 7), `${fixture.name}: inactive publication changed`);
        if (n) {
          const floor = await explicitFloor(device, sources.floorBoundary, fixture.F, p); floorCount = floor.count;
          if (fixture.reserve) assert(floorCount > fixture.reserve, 'fixture does not exceed ordinary floor reserve');
          const B = new Float64Array(fixture.B.length + floor.positions.length);
          B.set(fixture.B); B.set(floor.positions, fixture.B.length);
          const bVolumes = new Float64Array(nB + floorCount);
          bVolumes.set(weights.slice(nF, n)); bVolumes.set(floor.volumes, nB);
          const graph = buildBoundaryEnergyNeighborhood(fixture.F, B, { support: 3 * Math.fround(p.spacing) });
          const oracle = boundaryEnergyCsrReference(graph, p, { volumesF: weights.slice(0, nF), volumesB: bVolumes });
          for (let i = 0; i < n * 4; i++) {
            const error = Math.abs(actual[i] - oracle.forces[i]); maxError = Math.max(maxError, error);
            assert(error <= 3e-9 + 2e-5 * Math.abs(oracle.forces[i]), `${fixture.name}: force ${i} ${actual[i]} != ${oracle.forces[i]}`);
          }
        }
      }
      const initialVelocity = new Float32Array(capacity * 4);
      for (let i = 0; i < capacity; i++) initialVelocity.set([.1, -.2, .3, 0], i * 4);
      const dt = fixture.name === 'empty preserves publication' ? 0 : 1 / 120;
      const mass = .000512;
      device.queue.writeBuffer(velocities, 0, initialVelocity);
      device.queue.writeBuffer(frameStatus, 0, new Uint32Array(4));
      const kickEncoder = device.createCommandEncoder();
      const kicked = kick.encode(kickEncoder, { countF: nF, countB: nB, dt, mass,
        maxEdges: capacity * 729, positions, velocities, forces: published, status: owner.status, frameStatus });
      let kickFlags, finalVelocity;
      try {
        device.queue.submit([kickEncoder.finish()]);
        kickFlags = new Uint32Array(await read(device, frameStatus));
        finalVelocity = new Float32Array(await read(device, kicked.velocities));
      } finally { await device.queue.onSubmittedWorkDone(); kicked.uniforms.forEach(b => b.destroy()); }
      assert((kickFlags[0] !== 0) === !!fixture.reject, `${fixture.name}: kick rejection ${[...kickFlags]}`);
      for (let i = 0; i < finalVelocity.length; i++) {
        const expected = !fixture.reject && i < nF * 4 && i % 4 !== 3
          ? initialVelocity[i] + actual[i] / Math.fround(mass) * Math.fround(dt) : initialVelocity[i];
        assert(Math.abs(finalVelocity[i] - expected) <= 1e-7 + 1e-6 * Math.abs(expected),
          `${fixture.name}: velocity ${i} ${finalVelocity[i]} != ${expected}`);
      }
      report.cases.push({ name: fixture.name, countF: nF, countB: nB, floorCount, status: [...status], maxError,
        kickStatus: [...kickFlags], forceAndKickVerified: true,
        encodeQueueReadbackWallMs: wallMs }); show();
    }
    report.passed = report.errors.length === 0;
  } catch (error) { report.errors.push(error.stack ?? String(error)); }
  finally {
    if (device) await device.queue.onSubmittedWorkDone().catch(() => {});
    kick?.destroy(); owner?.destroy(); owned.forEach(b => b.destroy()); show();
  }
}
run();
