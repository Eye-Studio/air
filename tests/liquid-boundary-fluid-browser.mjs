import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { surfaceEnergyBoundaryReference } from '../engine/water/surface-energy-boundary-reference.mjs';
import { stageFloorBoundarySamples } from '../engine/water/floor-boundary-samples.mjs';

const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { document.getElementById('results').textContent = JSON.stringify(report, null, 2); };
let device;
const physical = { spacing: .008, epsilon: .05, gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047 };
const initial = new Float32Array([0, .3, 0, 7, .012, .3, 0, -7]);
const solid = new Float32Array([0, .29, 0, 0]);
const equal = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
try {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  const files = { contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density',
    frame: 'liquid-frame', root: 'liquid-root', boundaryNeighbors: 'liquid-boundary-neighbors',
    boundaryEnergy: 'liquid-surface-energy-boundary', boundaryKick: 'liquid-boundary-kick' };
  const sources = {};
  for (const [key, file] of Object.entries(files)) {
    const r = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
    if (!r.ok) throw Error(`HTTP ${r.status}: ${file}`);
    sources[key] = await r.text();
  }
  report.shaderHashes = {};
  for (const [key, source] of Object.entries(sources)) {
    report.shaderHashes[key] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
      new TextEncoder().encode(source.replaceAll('\r\n', '\n')))), b => b.toString(16).padStart(2, '0')).join('');
  }
  const scene = createGlassLiquidScene();
  for (const name of ['coupled', 'successful-prefix', 'floor-volume', 'updated-boundary', 'empty-then-resume', 'double-pressure-mass', 'no-solids', 'pause', 'edge-budget-rejection',
    'second-csr-rejection', 'sticky-csr-third', 'second-substep-rejection', 'sticky-third-substep', 'failed-then-paused', 'force-overflow']) {
    report.phase = name; show();
    let owner, boundaryBuffer, readback, traceBuffer;
    try {
      const csrFailure = ['second-csr-rejection', 'sticky-csr-third'].includes(name);
      const start = initial.slice();
      if (csrFailure) start[4] = .024001;
      const B = name === 'no-solids' ? new Float32Array(0) : name === 'floor-volume'
        ? Float32Array.from(stageFloorBoundarySamples(initial, { spacing: physical.spacing, floorY: .285 }).positions)
        : solid.slice();
      const dt = name === 'pause' ? 0 : csrFailure || name === 'successful-prefix' ? Math.fround(.004) : Math.fround(1 / 120);
      const density = { ...scene.density, mass: scene.density.mass * (name === 'double-pressure-mass' ? 2 : 1) };
      const parameters = { ...physical, boundaryCapacity: Math.max(1, B.length / 4),
        maxEdges: name === 'edge-budget-rejection' ? 1 : csrFailure ? 5 : name === 'floor-volume' ? 100000 : 64 };
      if (name === 'force-overflow') parameters.gammaFV = 1e38;
      const variant = { ...sources };
      if (['second-substep-rejection', 'sticky-third-substep', 'failed-then-paused'].includes(name)) {
        variant.boundaryKick = variant.boundaryKick.replace('let countF = params.control.x;',
          'if (params.time.x > 0.005) { rejectKick(id.x); return; }\n  let countF = params.control.x;');
      }
      owner = await createLiquidFluidGpu(device, variant, { capacity: 4, bucketCount: 64, boundaryEnergy: parameters });
      const originalVelocity = new Float32Array(8);
      if (csrFailure) { originalVelocity[0] = .02; originalVelocity[4] = -.02; }
      const tail = new Float32Array([11, 12, 13, 14, 21, 22, 23, 24]);
      owner.upload(start, originalVelocity, scene.initialVessel, 2);
      device.queue.writeBuffer(owner.velocities, 32, tail);
      boundaryBuffer = device.createBuffer({ size: Math.max(16, B.byteLength), usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE });
      if (B.length) device.queue.writeBuffer(boundaryBuffer, 0, B);
      density.boundary = { positions: boundaryBuffer, count: B.length / 4 };
      const packet = scene.initialMotion.slice();
      packet[0] = packet[1] = packet[2] = 0; packet[3] = dt;
      if (name === 'floor-volume') { packet[11] = .285; packet[15] = packet[23] = 1; }
      if (name === 'updated-boundary') {
        owner.stepFrame([packet], density);
        // Reset the fluid, but reuse the adapter's existing GPU allocations.
        owner.upload(start, originalVelocity, scene.initialVessel, 2);
        device.queue.writeBuffer(owner.velocities, 32, tail);
        B[1] = .31; device.queue.writeBuffer(boundaryBuffer, 0, B);
      }
      if (name === 'empty-then-resume') {
        owner.stepFrame([packet], density);
        owner.upload(new Float32Array(0), new Float32Array(0), scene.initialVessel, 0);
        const emptyResult = owner.stepFrame([packet], { ...density, boundary: { positions: boundaryBuffer, count: 0 } });
        const emptyReadback = device.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        try {
          const e = device.createCommandEncoder();
          e.copyBufferToBuffer(emptyResult.status, 0, emptyReadback, 0, 16);
          e.copyBufferToBuffer(emptyResult.capillaryStatus, 0, emptyReadback, 16, 16);
          device.queue.submit([e.finish()]); await emptyReadback.mapAsync(GPUMapMode.READ);
          const words = Array.from(new Uint32Array(emptyReadback.getMappedRange())); emptyReadback.unmap();
          if (words[0] !== 0 || !equal(words.slice(4), [0, 0, 0, 0])) throw Error('Empty reused chain failed');
        } finally { await device.queue.onSubmittedWorkDone(); emptyReadback.destroy(); }
        owner.upload(start, originalVelocity, scene.initialVessel, 2);
        device.queue.writeBuffer(owner.velocities, 32, tail);
      }
      const packets = [packet];
      if (csrFailure) { packets.push(packet.slice()); if (name === 'sticky-csr-third') packets.push(packet.slice()); }
      if (['second-substep-rejection', 'sticky-third-substep', 'failed-then-paused'].includes(name)) {
        const good = packet.slice(); good[3] = .004;
        packets.unshift(good);
        if (name === 'sticky-third-substep') packets.push(good.slice());
        if (name === 'failed-then-paused') { const paused = good.slice(); paused[3] = 0; packets.push(paused); }
      }
      // Capture the actual encoded chain, not a separately replayed simulation.
      traceBuffer = device.createBuffer({ size: packets.length * 128,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      let energyIndex = 0, commitIndex = 0;
      const createEncoder = device.createCommandEncoder;
      device.createCommandEncoder = function (descriptor) {
        const encoder = createEncoder.call(device, descriptor), begin = encoder.beginComputePass;
        encoder.beginComputePass = function (descriptor) {
          const pass = begin.call(encoder, descriptor), bind = pass.setBindGroup, end = pass.end;
          let group;
          pass.setBindGroup = function (index, value) { group = value; return bind.call(pass, index, value); };
          // WebGPU bind groups do not expose descriptors; intercept their creation below.
          pass.end = function () {
            end.call(pass);
            if (descriptor.label === 'publishSurfaceTension') {
              const entries = groups.get(group).entries;
              const offset = energyIndex++ * 128;
              encoder.copyBufferToBuffer(entries[4].resource.buffer, 0, traceBuffer, offset, 16);
              encoder.copyBufferToBuffer(entries[5].resource.buffer, 0, traceBuffer, offset + 16, 32);
              encoder.copyBufferToBuffer(entries[6].resource.buffer, 0, traceBuffer, offset + 48, 32);
            }
            if (descriptor.label === 'liquid-fluid-commitVesselFrame') {
              const offset = commitIndex++ * 128;
              encoder.copyBufferToBuffer(owner.status, 0, traceBuffer, offset + 80, 16);
              encoder.copyBufferToBuffer(owner._workingPositions, 0, traceBuffer, offset + 96, 32);
            }
          };
          return pass;
        };
        return encoder;
      };
      const groups = new WeakMap(), createGroup = device.createBindGroup;
      device.createBindGroup = function (descriptor) {
        const group = createGroup.call(device, descriptor); groups.set(group, descriptor); return group;
      };
      let result;
      try { result = owner.stepFrame(packets, density); }
      finally { device.createCommandEncoder = createEncoder; device.createBindGroup = createGroup; }
      readback = device.createBuffer({ size: 704, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(result.positions, 0, readback, 0, 32);
      encoder.copyBufferToBuffer(result.velocities, 0, readback, 32, 64);
      encoder.copyBufferToBuffer(result.vessel, 0, readback, 96, 48);
      encoder.copyBufferToBuffer(result.status, 0, readback, 144, 528);
      encoder.copyBufferToBuffer(result.capillaryStatus, 0, readback, 672, 16);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const bytes = readback.getMappedRange().slice(0); readback.unmap();
      await traceBuffer.mapAsync(GPUMapMode.READ);
      const traceBytes = traceBuffer.getMappedRange().slice(0); traceBuffer.unmap();
      const trace = packets.map((_, i) => ({
        energy: Array.from(new Uint32Array(traceBytes, i * 128, 4)),
        force: Array.from(new Float32Array(traceBytes, i * 128 + 16, 8)),
        frozenForce: Array.from(new Float32Array(traceBytes, i * 128 + 48, 8)),
        root: Array.from(new Uint32Array(traceBytes, i * 128 + 80, 4)),
        positions: Array.from(new Float32Array(traceBytes, i * 128 + 96, 8)),
      }));
      const positions = new Float32Array(bytes, 0, 8), velocities = new Float32Array(bytes, 32, 16);
      const vessel = new Float32Array(bytes, 96, 12), status = new Uint32Array(bytes, 144, 4);
      const energyStatus = new Uint32Array(bytes, 672, 4);
      const rejection = /rejection|sticky|overflow|failed-then/.test(name);
      let passed = equal(velocities.slice(8), tail), positionError = 0, velocityError = 0;
      if (rejection || dt === 0) {
        passed &&= equal(positions, start) && equal(velocities.slice(0, 8), originalVelocity)
          && equal(vessel, scene.initialVessel) && (rejection ? status[0] !== 0 : status[0] === 0);
        if (packets.length > 1) passed &&= trace[0].root[0] === 0 && trace[1].root[0] !== 0
          && !equal(trace[0].positions, start) && trace.at(-1).root[0] !== 0;
        if (csrFailure) passed &&= trace[0].energy[0] === 0 && trace[1].energy[0] !== 0
          && equal(trace[1].force, trace[1].frozenForce) && equal(trace[1].force, trace[0].force);
      } else {
        const force = surfaceEnergyBoundaryReference(start, B, { ...physical, maxVisits: 512 }).forceF;
        for (let i = 0; i < 2; i++) for (let axis = 0; axis < 3; axis++) {
          const offset = i * 4 + axis, expectedV = force[offset] / density.mass * dt;
          positionError = Math.max(positionError, Math.abs(positions[offset] - (start[offset] + expectedV * dt)));
          velocityError = Math.max(velocityError, Math.abs(velocities[offset] - expectedV));
        }
        passed &&= status[0] === 0 && energyStatus[0] === 0 && positionError < 1e-7 && velocityError < 1e-5
          && positions[3] === 7 && positions[7] === -7;
      }
      report.cases.push({ name, passed, boundaryCount: B.length / 4, status: Array.from(status), energyStatus: Array.from(energyStatus),
        positionError, velocityError, trace, positions: Array.from(positions), velocities: Array.from(velocities.slice(0, 8)) });
      if (!passed) throw Error(`Failed ${name}`);
    } finally {
      await device.queue.onSubmittedWorkDone();
      await owner?.dispose(); boundaryBuffer?.destroy(); readback?.destroy(); traceBuffer?.destroy();
    }
  }
  report.phase = report.errors.length ? 'failed' : 'passed';
} catch (error) { report.phase = 'failed'; report.errors.push(String(error.stack ?? error)); }
show();
