import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { surfaceEnergyReference } from '../engine/water/surface-energy-reference.mjs';

const output = document.getElementById('results');
const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { output.textContent = JSON.stringify(report, null, 2); };
const shaderHash = async source => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(source.replaceAll('\r\n', '\n')))), b => b.toString(16).padStart(2, '0')).join('');
const buffers = [];
let device;
try {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  const files = { contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density',
    frame: 'liquid-frame', root: 'liquid-root', energy: 'liquid-surface-energy', kick: 'liquid-capillary-kick' };
  const sources = {};
  for (const [key, file] of Object.entries(files)) {
    const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    sources[key] = await response.text();
  }
  const scene = createGlassLiquidScene({ surfaceTension: true });
  // Pair is outside all glass walls, above the floor; underdense PBF produces no correction.
  const initial = new Float32Array([0, .3, 0, 1, .012, .3, 0, 1]);
  const velocities = new Float32Array(8);
  const energy = surfaceEnergyReference(initial, scene.capillarity);
  report.pairAcceleration = Array.from(energy.acceleration);
  for (const name of ['positive', 'zero-sigma', 'pause', 'second-substep-rejection', 'force-overflow', 'negative-capacity']) {
    report.phase = name; show();
    let owner;
    try {
      const variant = { ...sources };
      if (name === 'negative-capacity') variant.kick = variant.kick.replace(
        'let capacity = params.capacity;', 'let capacity = params.capacity + 1u;');
      if (name === 'second-substep-rejection') variant.kick = variant.kick.replace(
        'let count = params.count;',
        'if (params.dt > 0.005) { if (id.x == 0u) { atomicOr(&frameStatus[0], 1u); } return; }\n  let count = params.count;');
      const capillarity = { ...scene.capillarity,
        sigma: name === 'zero-sigma' ? 0 : name === 'force-overflow' ? 1e38 : scene.capillarity.sigma };
      owner = await createLiquidFluidGpu(device, variant, { capacity: 2, bucketCount: 64, capillarity });
      owner.upload(initial, velocities, scene.initialVessel, 2);
      const packet = scene.initialMotion.slice();
      packet[0] = packet[1] = packet[2] = 0;
      packet[3] = name === 'pause' ? 0 : Math.fround(1 / 120);
      const packets = [packet];
      if (name === 'second-substep-rejection') {
        const first = packet.slice(); first[3] = .004; packets.unshift(first);
      }
      const trace = [];
      const traceBuffer = device.createBuffer({ size: 4096,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      buffers.push(traceBuffer);
      const originalEncoder = device.createCommandEncoder;
      device.createCommandEncoder = function (descriptor) {
        const encoder = originalEncoder.call(device, descriptor);
        const begin = encoder.beginComputePass;
        encoder.beginComputePass = function (passDescriptor) {
          const pass = begin.call(encoder, passDescriptor), end = pass.end;
          pass.end = function () {
            end.call(pass);
            encoder.copyBufferToBuffer(owner._status, 0, traceBuffer, trace.length * 16, 16);
            trace.push(passDescriptor.label);
          };
          return pass;
        };
        return encoder;
      };
      let result;
      try { result = owner.stepFrame(packets, scene.density); }
      finally { device.createCommandEncoder = originalEncoder; }
      const readback = device.createBuffer({ size: 656,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      buffers.push(readback);
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(result.positions, 0, readback, 0, 32);
      encoder.copyBufferToBuffer(result.velocities, 0, readback, 32, 32);
      encoder.copyBufferToBuffer(result.vessel, 0, readback, 64, 48);
      encoder.copyBufferToBuffer(result.status, 0, readback, 112, 528);
      encoder.copyBufferToBuffer(result.capillaryStatus, 0, readback, 640, 16);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      let bytes;
      try { bytes = readback.getMappedRange().slice(0); } finally { readback.unmap(); }
      const p = new Float32Array(bytes, 0, 8), v = new Float32Array(bytes, 32, 8);
      const vessel = new Float32Array(bytes, 64, 12), status = new Uint32Array(bytes, 112, 132);
      const expectedReject = ['second-substep-rejection', 'force-overflow', 'negative-capacity'].includes(name);
      await traceBuffer.mapAsync(GPUMapMode.READ);
      let traceWords;
      try { traceWords = new Uint32Array(traceBuffer.getMappedRange().slice(0)); }
      finally { traceBuffer.unmap(); }
      const firstFailure = trace.findIndex((_, i) => traceWords[i * 4] !== 0);
      let accepted = expectedReject ? status[0] !== 0 : status[0] === 0;
      if (name === 'second-substep-rejection') accepted &&= firstFailure > trace.indexOf('liquid-fluid-commitVesselFrame');
      let maxPositionError = 0, maxVelocityError = 0;
      if (name === 'positive') {
        for (let i = 0; i < 8; i++) {
          const dv = energy.acceleration[i] * packet[3];
          const expectedPosition = i % 4 === 3 ? initial[i] : initial[i] + dv * packet[3];
          maxPositionError = Math.max(maxPositionError, Math.abs(p[i] - expectedPosition));
          maxVelocityError = Math.max(maxVelocityError, Math.abs(v[i] - dv));
        }
        accepted &&= maxPositionError < 2e-8 && maxVelocityError < 2e-7;
      } else {
        accepted &&= p.every((n, i) => Object.is(n, initial[i])) && v.every((n, i) => Object.is(n, velocities[i]));
        if (expectedReject || name === 'pause') accepted &&= vessel.every((n, i) => Object.is(n, scene.initialVessel[i]));
      }
      report.cases.push({ name, accepted, maxPositionError, maxVelocityError,
        kickShaderHash: await shaderHash(variant.kick), energyShaderHash: await shaderHash(variant.energy),
        firstFailure: firstFailure < 0 ? null : trace[firstFailure],
        firstFailureIndex: firstFailure,
        root: Array.from(status.slice(0, 4)), density: Array.from(status.slice(64, 68)),
        motion: Array.from(status.slice(128, 132)), capillary: Array.from(new Uint32Array(bytes, 640, 4)),
        positions: Array.from(p), velocities: Array.from(v) });
      show();
    } finally { await owner?.dispose(); }
  }
  report.phase = report.cases.every(c => c.accepted) && !report.errors.length ? 'passed' : 'failed';
  report.scope = 'Actual browser GPU kick/drift, zero sigma, pause and transactional rejection; NOT physical puddle/volume/stability/native acceptance';
} catch (error) { report.phase = 'failed'; report.failure = error.message; }
finally {
  if (device) {
    try { await device.queue.onSubmittedWorkDone(); } catch { device.destroy(); await device.lost; }
    buffers.forEach(b => b.destroy()); device.destroy();
  }
  show();
}
