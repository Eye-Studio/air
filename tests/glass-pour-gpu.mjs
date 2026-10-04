import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';
import { decodeGlassGpuFeedback, GLASS_FEEDBACK_BYTES } from '../engine/game/glass-gpu-feedback.mjs';
import { toVesselLocal } from '../engine/water/vessel.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { planLiquidSupportTiles } from '../engine/water/liquid-sparse-support.mjs';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { packSparseOracle } from './liquid-sparse-oracle.mjs';

export function pourIntent(time) {
  if (time < .75) return { linearVelocity: { x: 0, y: .12, z: 0 } };
  if (time < 2.75) return { angularVelocity: { x: 0, y: 0, z: -Math.PI / 4 } };
  return {};
}

// Diagnostic interpolation only: this is not a conservative volume integral.
export function fieldAt(field, point) {
  const dimensions = [field[2], field[3], field[4]];
  const q = point.map((p, k) => (p - field[8 + k]) / field[12 + k]);
  if (q.some((v, k) => v < 0 || v > dimensions[k] - 1)) return 0;
  const base = q.map((v, k) => Math.min(Math.floor(v), dimensions[k] - 2));
  const fraction = q.map((v, k) => v - base[k]);
  let value = 0;
  for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const index = ((base[2] + z) * dimensions[1] + base[1] + y) * dimensions[0] + base[0] + x;
    const weight = [x, y, z].reduce((a, v, k) => a * (v ? fraction[k] : 1 - fraction[k]), 1);
    value += weight * field[32 + index * 4];
  }
  return value;
}

async function run() {
  const output = document.getElementById('results');
  const report = { kind: 'production-glass-pour-v1', phase: 'initializing', checkpoints: [], errors: [], shaderHashes: {} };
  const show = () => { output.textContent = JSON.stringify(report, null, 2); };
  let device, runtime, feedbackBuffer, sparseGpu;
  const owned = [];
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU unavailable');
    device = await adapter.requestDevice();
    report.adapter = { vendor: adapter.info.vendor, architecture: adapter.info.architecture };
    device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
    const sources = {};
    const capillary = new URLSearchParams(window.location.search).get('capillary') === '1';
    const sparseGpuEnabled = new URLSearchParams(window.location.search).get('sparseGpu') === '1';
    const names = ['contact', 'motion', 'density', 'frame', 'root', 'surface'];
    if (capillary) names.push('energy', 'kick');
    if (sparseGpuEnabled) names.push('sparse-support');
    for (const name of names) {
      const file = name === 'contact' ? 'liquid-glass-contact' : name === 'energy' ? 'liquid-surface-energy'
        : name === 'kick' ? 'liquid-capillary-kick' : `liquid-${name}`;
      const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      sources[name] = await response.text();
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sources[name].replaceAll('\r\n', '\n')));
      report.shaderHashes[name] = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    }
    const scene = createGlassLiquidScene({ surfaceTension: capillary });
    report.capillarity = scene.capillarity;
    report.count = scene.count;
    report.authoredVolumeM3 = scene.count * scene.surface.particleVolume;
    report.dt = .025; report.substeps = 3; report.iterations = scene.density.iterations;
    runtime = await createGlassLiquidRuntime(device, scene, sources, scene.surfaceRuntime);
    await runtime.initialized;
    if (sparseGpuEnabled) sparseGpu = await createLiquidSparseSupportGpu(device,
      assembleLiquidSparseSupport(sources['sparse-support'], sources.surface), {
        pitch: scene.surface.step[0], supportRadius: scene.surface.support,
        tileCells: 8, referenceCapacity: 8192, tileCapacity: 2048 });
    const readback = size => {
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      owned.push(buffer); return buffer;
    };
    feedbackBuffer = readback(GLASS_FEEDBACK_BYTES);
    const sparseWitness = particles => {
      const plan = planLiquidSupportTiles({ positions: particles, count: scene.count,
        pitch: scene.surface.step[0], supportRadius: scene.surface.support,
        tileCells: 8, maxTiles: 2048, maxReferences: 32768 });
      return { tileCount: plan.tileCount, references: plan.referenceCount,
        nodesIncludingSharedFaces: plan.tileCount * plan.nodesPerTile,
        pitch: plan.pitch, support: plan.supportRadius,
        scope: 'CPU diagnostic coverage of actual GPU particles, not reconstructed liquid or visible-volume proof' };
    };
    const sparseGpuWitness = async (positions, particles) => {
      if (!sparseGpu) return null;
      const start = performance.now();
      const encoder = device.createCommandEncoder();
      const result = sparseGpu.encode(encoder, { positions, count: scene.count });
      const buffer = readback(sparseGpu.byteLength + 16);
      encoder.copyBufferToBuffer(sparseGpu.plan, 0, buffer, 0, sparseGpu.byteLength);
      encoder.copyBufferToBuffer(sparseGpu.status, 0, buffer, sparseGpu.byteLength, 16);
      device.queue.submit([encoder.finish()]);
      let words;
      try {
        await buffer.mapAsync(GPUMapMode.READ);
        try { words = new Uint32Array(buffer.getMappedRange().slice(0)); } finally { buffer.unmap(); }
      } finally {
        await device.queue.onSubmittedWorkDone(); result.uniforms.forEach(b => b.destroy());
      }
      const elapsed = performance.now() - start;
      const cpu = planLiquidSupportTiles({ positions: particles, count: scene.count,
        pitch: sparseGpu.parameters.pitch, supportRadius: sparseGpu.parameters.supportRadius,
        tileCells: 8, maxTiles: 2048, maxReferences: 8192 });
      const expected = packSparseOracle(cpu, sparseGpu.parameters);
      const mismatch = expected.findIndex((v, i) => v !== words[i]);
      const status = Array.from(words.slice(expected.length));
      if (status[0] !== 0 || mismatch !== -1) throw new Error(`sparse GPU oracle failed word${mismatch}, status${status}`);
      return { status, tileCount: words[1], references: words[2],
        nodesIncludingSharedFaces: words[1] * 729, elapsedEncodeQueueReadbackMs: elapsed,
        exactCpuMatch: true, scope: 'Actual GPU support plan, not scalar field or gameplay frame time' };
    };
    async function readFrame(result) {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, feedbackBuffer, 0, 32);
      encoder.copyBufferToBuffer(runtime.renderData.field, 64, feedbackBuffer, 32, 48);
      encoder.copyBufferToBuffer(result.simulation.status, 0, feedbackBuffer, 80, 4);
      encoder.copyBufferToBuffer(runtime.renderData.status, 0, feedbackBuffer, 84, 16);
      device.queue.submit([encoder.finish()]);
      await feedbackBuffer.mapAsync(GPUMapMode.READ);
      try {
        const bytes = feedbackBuffer.getMappedRange().slice(0);
        try { return decodeGlassGpuFeedback(bytes, runtime.renderData.feedbackOptions); }
        catch (error) {
          report.rejectedFeedback = { header: Array.from(new Float32Array(bytes, 0, 8)),
            root: new Uint32Array(bytes, 80, 1)[0], surface: Array.from(new Uint32Array(bytes, 84, 4)) };
          throw error;
        }
      }
      finally { feedbackBuffer.unmap(); }
    }
    async function snapshot(result, feedback) {
      const fieldBytes = (32 + feedback.nodeCount * 4) * 4;
      const particleBytes = scene.count * 16;
      const buffer = readback(fieldBytes + particleBytes);
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, buffer, 0, fieldBytes);
      encoder.copyBufferToBuffer(result.simulation.positions, 0, buffer, fieldBytes, particleBytes);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      let bytes;
      try { bytes = buffer.getMappedRange().slice(0); } finally { buffer.unmap(); }
      const field = new Float32Array(bytes, 0, fieldBytes / 4);
      const particles = new Float32Array(bytes, fieldBytes, particleBytes / 4);
      let onFloor = 0, inVessel = 0, centersUnderIso = 0, occupiedNodes = 0;
      for (let i = 0; i < scene.count; i++) {
        const p = Array.from(particles.slice(i * 4, i * 4 + 3));
        if (!p.every(Number.isFinite)) throw new Error('Nonfinite published particle');
        const local = toVesselLocal(scene.vessel, { x: p[0], y: p[1], z: p[2] });
        if (Math.hypot(local.x, local.z) < scene.vessel.innerRadius && local.y >= scene.vessel.bottomThickness && local.y <= scene.vessel.height) inVessel++;
        if (p[1] <= scene.floorY + scene.radius + 1e-4) onFloor++;
        if (fieldAt(field, p) < field[5]) centersUnderIso++;
      }
      for (let i = 0; i < feedback.nodeCount; i++) if (field[32 + i * 4] >= field[5]) occupiedNodes++;
      report.checkpoints.push({ clock: feedback.clock, nodeCount: feedback.nodeCount, onFloor, inVessel,
        centersUnderIso, occupiedNodes, pose: scene.vessel.pose, sparseSupport: sparseWitness(particles),
        sparseGpuSupport: await sparseGpuWitness(result.simulation.positions, particles) });
      show();
    }
    for (let frame = 0; frame < 240; frame++) {
      report.phase = 'simulating'; report.frame = frame;
      const result = runtime.submitFrame(prepareGlassControlFrame(scene, pourIntent(frame * report.dt), report.dt));
      await result.render.completion;
      let feedback;
      try { feedback = await readFrame(result); }
      catch (error) {
        const particleBytes = scene.count * 16;
        const buffer = readback(particleBytes + 528 + (result.simulation.capillaryStatus ? 16 : 0));
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(result.simulation.positions, 0, buffer, 0, scene.count * 16);
        encoder.copyBufferToBuffer(result.simulation.status, 0, buffer, particleBytes, 528);
        if (result.simulation.capillaryStatus) encoder.copyBufferToBuffer(result.simulation.capillaryStatus, 0, buffer, particleBytes + 528, 16);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        let particles;
        try {
          const bytes = buffer.getMappedRange().slice(0);
          particles = new Float32Array(bytes, 0, scene.count * 4);
          const status = new Uint32Array(bytes, particleBytes, 132);
          report.rejectedStages = { root: Array.from(status.slice(0, 4)),
            density: Array.from(status.slice(64, 68)), motion: Array.from(status.slice(128, 132)),
            capillary: result.simulation.capillaryStatus ? Array.from(new Uint32Array(bytes, particleBytes + 528, 4)) : null };
        }
        finally { buffer.unmap(); }
        const lower = [Infinity, Infinity, Infinity], upper = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < scene.count; i++) for (let k = 0; k < 3; k++) {
          lower[k] = Math.min(lower[k], particles[i * 4 + k] - scene.surface.support);
          upper[k] = Math.max(upper[k], particles[i * 4 + k] + scene.surface.support);
        }
        // Exact f32 directed lattice planning remains the shader's responsibility.
        const minimumDimensions = lower.map((v, k) => Math.ceil((upper[k] - v) / scene.surface.step[k]) + 1);
        report.rejectedParticleDomain = { lower, upper, minimumDimensions,
          approximateMinimumNodes: minimumDimensions.reduce((a, b) => a * b, 1),
          nodeCapacity: scene.surfaceRuntime.nodeCapacity };
        report.rejectedSparseSupport = sparseWitness(particles);
        report.rejectedSparseGpuSupport = await sparseGpuWitness(result.simulation.positions, particles);
        throw error;
      }
      scene.vessel.pose = { position: feedback.position, orientation: feedback.orientation };
      scene.vessel.previousPose = structuredClone(scene.vessel.pose);
      if ([0, 29, 109, 159, 239].includes(frame)) await snapshot(result, feedback);
      if (frame % 20 === 0) show();
    }
    report.phase = 'complete';
    report.scope = 'Real GPU trajectory/particle counts and sampled field; NOT conserved visible volume, optical acceptance or gameplay FPS';
  } catch (error) { report.phase = 'failed'; report.failure = error.message; }
  finally {
    if (device) {
      const retired = await Promise.allSettled([runtime?.dispose(), device.queue.onSubmittedWorkDone()]);
      if (retired[1].status === 'rejected') { device.destroy(); await device.lost; }
      sparseGpu?.destroy();
      owned.forEach(buffer => buffer.destroy()); device.destroy();
      if (retired.some(r => r.status === 'rejected')) report.retirementFailure = true;
    }
    show();
  }
}

if (typeof document !== 'undefined') void run();
