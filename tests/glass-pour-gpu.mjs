import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';
import { decodeGlassGpuFeedback, GLASS_FEEDBACK_BYTES } from '../engine/game/glass-gpu-feedback.mjs';
import { toVesselLocal } from '../engine/water/vessel.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { planLiquidSupportTiles } from '../engine/water/liquid-sparse-support.mjs';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createSparseGeometricGpu } from '../rhi/liquid-sparse-geometric-gpu.mjs';
import { encloseSparseLiquidVisibleVolume } from '../engine/water/sparse-surface-volume.mjs';
import { glassDomainFromPose } from '../engine/water/glass-pose-domain.mjs';
import { packSparseOracle } from './liquid-sparse-oracle.mjs';
import {
  GEOMETRIC_FLOOR_TOLERANCE,
  assessGlassPourCompletion,
  assertGlassPourFloorCausality,
  classifyGlassPourFloorWitness,
  createGlassPourFloorFailureLatch,
  preserveGlassPourFloorRawCounts,
} from './helpers/glass-pour-floor-contract.mjs';

export function pourIntent(time) {
  if (time < .75) return { linearVelocity: { x: 0, y: .12, z: 0 } };
  if (time < 2.75) return { angularVelocity: { x: 0, y: 0, z: -Math.PI / 4 } };
  return {};
}

/** True when the sample lies inside the published field lattice (inclusive last index). */
export function pointInsideFieldGrid(field, point) {
  const dimensions = [field[2], field[3], field[4]];
  const q = point.map((p, k) => (p - field[8 + k]) / field[12 + k]);
  return !q.some((v, k) => v < 0 || v > dimensions[k] - 1);
}

// Diagnostic interpolation only: this is not a conservative volume integral.
// Outside-grid samples return 0 and must not be treated as below-iso spill proof.
export function fieldAt(field, point) {
  if (!pointInsideFieldGrid(field, point)) return 0;
  const dimensions = [field[2], field[3], field[4]];
  const q = point.map((p, k) => (p - field[8 + k]) / field[12 + k]);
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

function particleInsidePosedVessel(vessel, worldPoint) {
  const local = toVesselLocal(vessel, worldPoint);
  return Math.hypot(local.x, local.z) < vessel.innerRadius
    && local.y >= vessel.bottomThickness && local.y <= vessel.height;
}

async function run() {
  const output = document.getElementById('results');
  const report = { kind: 'production-glass-pour-v1', phase: 'initializing', checkpoints: [], errors: [],
    shaderHashes: {}, floorClassifications: [], floorFailureLatch: null };
  const show = () => { output.textContent = JSON.stringify(report, null, 2); };
  let device, runtime, feedbackBuffer, sparseGpu, sparseField;
  const owned = [];
  const floorLatch = createGlassPourFloorFailureLatch();
  const recordFloorWitness = (witness, at) => {
    const classification = classifyGlassPourFloorWitness(witness);
    assertGlassPourFloorCausality(classification);
    const latch = floorLatch.observe(classification);
    const entry = {
      at, classification, latch,
      raw: preserveGlassPourFloorRawCounts(witness),
      scope: 'Floor publication classifier only; require separate image and frame-timing witnesses for visual/perf gates',
    };
    report.floorClassifications.push(entry);
    report.floorFailureLatch = latch;
    return entry;
  };
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU unavailable');
    device = await adapter.requestDevice();
    report.adapter = { vendor: adapter.info.vendor, architecture: adapter.info.architecture };
    device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
    const sources = {};
    const capillary = new URLSearchParams(window.location.search).get('capillary') === '1';
    const sparseFieldEnabled = new URLSearchParams(window.location.search).get('sparseField') === '1';
    const sparseVolumeEnabled = sparseFieldEnabled && new URLSearchParams(window.location.search).get('sparseVolume') === '1';
    const sparseGpuEnabled = sparseFieldEnabled || new URLSearchParams(window.location.search).get('sparseGpu') === '1';
    const names = ['contact', 'motion', 'density', 'frame', 'root', 'surface'];
    if (capillary) names.push('energy', 'kick');
    if (sparseGpuEnabled) names.push('sparse-support');
    if (sparseFieldEnabled) names.push('sparse-geometric', 'geometric-field');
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
    if (sparseFieldEnabled) sparseField = await createSparseGeometricGpu(device,
      assembleLiquidSparseGeometric(sources['sparse-geometric'], sources['geometric-field']), {
        ...sparseGpu.parameters, nodeCapacity: 1048576,
        geometry: createLiquidGeometricSpec({ influenceM: scene.surface.support,
          particleVolumeM3: scene.surface.particleVolume }) });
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
    const sparseGpuWitness = async (positions, particles, vessel) => {
      if (!sparseGpu) return null;
      const start = performance.now();
      const encoder = device.createCommandEncoder();
      const result = sparseGpu.encode(encoder, { positions, count: scene.count });
      const geometry = sparseField?.encode(encoder, { positions, plan: result.plan,
        planStatus: result.status, planParameters: sparseGpu.parameters, vessel, count: scene.count });
      const fieldOffset = sparseGpu.byteLength + 16;
      const buffer = readback(fieldOffset + (sparseField ? sparseField.byteLength + 16 : 0));
      encoder.copyBufferToBuffer(sparseGpu.plan, 0, buffer, 0, sparseGpu.byteLength);
      encoder.copyBufferToBuffer(sparseGpu.status, 0, buffer, sparseGpu.byteLength, 16);
      if (geometry) {
        encoder.copyBufferToBuffer(geometry.field, 0, buffer, fieldOffset, sparseField.byteLength);
        encoder.copyBufferToBuffer(geometry.status, 0, buffer, fieldOffset + sparseField.byteLength, 16);
      }
      device.queue.submit([encoder.finish()]);
      let words;
      try {
        await buffer.mapAsync(GPUMapMode.READ);
        try { words = new Uint32Array(buffer.getMappedRange().slice(0)); } finally { buffer.unmap(); }
      } finally {
        await device.queue.onSubmittedWorkDone(); result.uniforms.forEach(b => b.destroy());
        geometry?.uniforms.forEach(b => b.destroy());
      }
      const elapsed = performance.now() - start;
      const cpu = planLiquidSupportTiles({ positions: particles, count: scene.count,
        pitch: sparseGpu.parameters.pitch, supportRadius: sparseGpu.parameters.supportRadius,
        tileCells: 8, maxTiles: 2048, maxReferences: 8192 });
      const expected = packSparseOracle(cpu, sparseGpu.parameters);
      const mismatch = expected.findIndex((v, i) => v !== words[i]);
      const status = Array.from(words.slice(expected.length, expected.length + 4));
      if (status[0] !== 0 || mismatch !== -1) throw new Error(`sparse GPU oracle failed word${mismatch}, status${status}`);
      let geometricField = null;
      if (geometry) {
        const offset = fieldOffset / 4;
        const fieldWords = words.subarray(offset, offset + sparseField.byteLength / 4);
        const fieldStatus = Array.from(words.subarray(offset + fieldWords.length));
        const fieldFloats = new Float32Array(fieldWords.buffer, fieldWords.byteOffset, fieldWords.length);
        const nodeBase = 32 + sparseField.parameters.tileCapacity * 4;
        let positiveNodes = 0, finiteNodes = 0;
        for (let i = 0; i < fieldWords[2]; i++) {
          const phi = fieldFloats[nodeBase + i * 4];
          if (Number.isFinite(phi)) finiteNodes++;
          if (phi > 0) positiveNodes++;
        }
        geometricField = { status: fieldStatus, tiles: fieldWords[1], nodes: fieldWords[2],
          positiveNodes, finiteNodes, clock: Array.from(fieldFloats.subarray(24, 26)),
          scope: 'Raw sparse geometry from committed fluid handles; not mass conservation or visible liquid' };
        if (fieldStatus[0] || fieldStatus[1] !== fieldWords[2] || fieldStatus[2] !== fieldWords[1]
          || fieldStatus[3] !== fieldWords[12] || finiteNodes !== fieldWords[2]) {
          report.rejectedSparseGeometricField = geometricField;
          throw new Error(`sparse geometric publication failed: ${fieldStatus}`);
        }
        if (sparseVolumeEnabled) {
          const startVolume = performance.now();
          const target = report.authoredVolumeM3;
          const glass = glassDomainFromPose(fieldFloats.subarray(16,19),fieldFloats.subarray(20,24),scene.dimensions.map(Math.fround));
          const bounds = encloseSparseLiquidVisibleVolume(fieldWords, {
            status: new Uint32Array(fieldStatus), glass,
            clipPlanes: [[0,1,0,Math.fround(-scene.floorY)]],
            absoluteToleranceM3: target * .0025, maxRefinements: 1000000, maxFrontier: 1000000,
          });
          geometricField.occupiedVolume = { targetVolumeM3: target, bounds,
            fractionLower: bounds.lowerVolumeM3 / target, fractionUpper: bounds.upperVolumeM3 / target,
            massWindowAccepted: bounds.converged && bounds.lowerVolumeM3 >= target*.98 && bounds.upperVolumeM3 <= target*1.02,
            cpuMs: performance.now()-startVolume,
            scope: 'Offline joint-clipped trilinear occupied volume, not physical conservation or frame performance' };
        }
      }
      return { status, tileCount: words[1], references: words[2],
        nodesIncludingSharedFaces: words[1] * 729, elapsedEncodeQueueReadbackMs: elapsed,
        exactCpuMatch: true, geometricField,
        scope: 'Actual GPU support plan and optional raw field, not gameplay frame time' };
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
          const surface = Array.from(new Uint32Array(bytes, 84, 4));
          report.rejectedFeedback = { header: Array.from(new Float32Array(bytes, 0, 8)),
            root: new Uint32Array(bytes, 80, 1)[0], surface,
            writtenNodes: surface[1],
            scope: 'Feedback rejection leaves prior coherent publication; not a fresh floor-geometry commit' };
          throw error;
        }
      }
      finally { feedbackBuffer.unmap(); }
    }
    async function snapshot(result, feedback, frame) {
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
      const iso = field[5];
      const floorLimit = scene.floorY + scene.radius + GEOMETRIC_FLOOR_TOLERANCE;
      let onFloor = 0, inVessel = 0, centersUnderIso = 0, occupiedNodes = 0, finiteNodes = 0;
      let outsideVesselOnFloor = 0, colocatedOutsideVesselFloorBelowIso = 0;
      for (let i = 0; i < scene.count; i++) {
        const p = Array.from(particles.slice(i * 4, i * 4 + 3));
        if (!p.every(Number.isFinite)) throw new Error('Nonfinite published particle');
        const world = { x: p[0], y: p[1], z: p[2] };
        const insideVessel = particleInsidePosedVessel(scene.vessel, world);
        if (insideVessel) inVessel++;
        const onFloorParticle = p[1] <= floorLimit;
        if (onFloorParticle) onFloor++;
        const insideGrid = pointInsideFieldGrid(field, p);
        const sample = insideGrid ? fieldAt(field, p) : null;
        if (sample !== null && sample < iso) centersUnderIso++;
        if (onFloorParticle && !insideVessel) {
          outsideVesselOnFloor++;
          if (insideGrid && sample < iso) colocatedOutsideVesselFloorBelowIso++;
        }
      }
      for (let i = 0; i < feedback.nodeCount; i++) {
        const phi = field[32 + i * 4];
        if (Number.isFinite(phi)) finiteNodes++;
        if (phi >= iso) occupiedNodes++;
      }
      // Expected clock is the independently scheduled committed frame time, not feedback.clock.
      const scheduledClock = (frame + 1) * report.dt;
      const floorWitness = {
        onFloor, inVessel, occupiedNodes, centersUnderIso,
        outsideVesselOnFloor, colocatedOutsideVesselFloorBelowIso,
        nodeCount: feedback.nodeCount, finiteNodes, writtenNodes: feedback.nodeCount,
        surfaceFlags: 0, rootFlags: 0, clock: feedback.clock, expectedClock: scheduledClock,
        approximateMinimumNodes: feedback.nodeCount, nodeCapacity: scene.surfaceRuntime.nodeCapacity,
      };
      const floor = recordFloorWitness(floorWitness, { frame, phase: 'checkpoint' });
      report.checkpoints.push({ clock: feedback.clock, scheduledClock, nodeCount: feedback.nodeCount,
        onFloor, inVessel, centersUnderIso, occupiedNodes, finiteNodes,
        outsideVesselOnFloor, colocatedOutsideVesselFloorBelowIso,
        floorClassification: floor.classification.kind,
        floorFreshness: floor.classification.freshness,
        floorLatchAcceptsCommittedFresh: floor.latch.acceptsCommittedFresh,
        pose: scene.vessel.pose, sparseSupport: sparseWitness(particles),
        sparseGpuSupport: await sparseGpuWitness(result.simulation.positions, particles, result.simulation.vessel),
        scope: 'Raw particle/field counts preserved; geometry class is not pour-complete/puddle/mass/image/FPS proof' });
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
        let onFloor = 0, inVessel = 0;
        for (let i = 0; i < scene.count; i++) {
          const p = [particles[i * 4], particles[i * 4 + 1], particles[i * 4 + 2]];
          for (let k = 0; k < 3; k++) {
            lower[k] = Math.min(lower[k], p[k] - scene.surface.support);
            upper[k] = Math.max(upper[k], p[k] + scene.surface.support);
          }
          if (Number.isFinite(p[1]) && p[1] <= scene.floorY + scene.radius + 1e-4) onFloor++;
          const local = toVesselLocal(scene.vessel, { x: p[0], y: p[1], z: p[2] });
          if (Math.hypot(local.x, local.z) < scene.vessel.innerRadius && local.y >= scene.vessel.bottomThickness && local.y <= scene.vessel.height) inVessel++;
        }
        // Exact f32 directed lattice planning remains the shader's responsibility.
        const minimumDimensions = lower.map((v, k) => Math.ceil((upper[k] - v) / scene.surface.step[k]) + 1);
        const approximateMinimumNodes = minimumDimensions.reduce((a, b) => a * b, 1);
        const nodeCapacity = scene.surfaceRuntime.nodeCapacity;
        report.rejectedParticleDomain = { lower, upper, minimumDimensions,
          approximateMinimumNodes, nodeCapacity, onFloor, inVessel };
        report.rejectedSparseSupport = sparseWitness(particles);
        report.rejectedSparseGpuSupport = await sparseGpuWitness(result.simulation.positions, particles, result.simulation.vessel);
        const surface = report.rejectedFeedback?.surface || [1, 0, 0, 0];
        const header = report.rejectedFeedback?.header || [];
        const headerNodes = [header[2], header[3], header[4]].every(n => Number.isInteger(n) && n >= 2)
          ? header[2] * header[3] * header[4] : 0;
        const incomplete = /incomplete/i.test(error.message);
        // No field readback here: leave co-located spill counts null (unknown), do not invent zeros.
        recordFloorWitness({
          onFloor, inVessel, occupiedNodes: null, centersUnderIso: null,
          outsideVesselOnFloor: null, colocatedOutsideVesselFloorBelowIso: null,
          nodeCount: headerNodes, finiteNodes: 0, writtenNodes: surface[1] || 0,
          surfaceFlags: surface[0] || 0, rootFlags: report.rejectedFeedback?.root || 0,
          clock: null, expectedClock: (frame + 1) * report.dt,
          approximateMinimumNodes, nodeCapacity,
          deferredWork: incomplete && !(approximateMinimumNodes > nodeCapacity),
        }, { frame, phase: 'rejected-feedback' });
        throw error;
      }
      scene.vessel.pose = { position: feedback.position, orientation: feedback.orientation };
      scene.vessel.previousPose = structuredClone(scene.vessel.pose);
      if ([0, 29, 109, 159, 239].includes(frame)) await snapshot(result, feedback, frame);
      if (frame % 20 === 0) show();
    }
    report.phase = 'complete';
    report.floorFailureLatch = floorLatch.snapshot();
    const lastFloor = report.floorClassifications.at(-1)?.classification || null;
    report.pourCompletion = assessGlassPourCompletion({
      trajectoryComplete: true,
      classification: lastFloor,
      failureLatched: report.floorFailureLatch?.latched === true,
    });
    report.scope = 'Real GPU trajectory/particle counts and sampled field; NOT conserved visible volume, optical acceptance or gameplay FPS. Checkpoint geometry class is not pour completion, puddle, image or FPS proof.';
  } catch (error) {
    report.phase = 'failed'; report.failure = error.message; report.floorFailureLatch = floorLatch.snapshot();
    report.pourCompletion = assessGlassPourCompletion({
      trajectoryComplete: false,
      classification: report.floorClassifications.at(-1)?.classification || null,
      failureLatched: report.floorFailureLatch?.latched === true,
    });
  }
  finally {
    if (device) {
      const retired = await Promise.allSettled([runtime?.dispose(), device.queue.onSubmittedWorkDone()]);
      if (retired[1].status === 'rejected') { device.destroy(); await device.lost; }
      sparseGpu?.destroy();
      sparseField?.destroy();
      owned.forEach(buffer => buffer.destroy()); device.destroy();
      if (retired.some(r => r.status === 'rejected')) report.retirementFailure = true;
    }
    show();
  }
}

if (typeof document !== 'undefined') void run();
