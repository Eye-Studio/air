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

export const FLOOR_WALL_DRAG_PER_S = 12;
const FLOOR_WALL_DRAG_ANCHOR = 'const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = 0.0;';

export function pourIntent(time) {
  if (time < .75) return { linearVelocity: { x: 0, y: .12, z: 0 } };
  if (time < 2.75) return { angularVelocity: { x: 0, y: 0, z: -Math.PI / 4 } };
  return {};
}

export function pourDenseAbQueries({ host = 'http://127.0.0.1:4188' } = {}) {
  const base = `${host}/tests/glass-pour-gpu.html`;
  return {
    controlA: `${base}?floorWallDrag=0`,
    candidateB: `${base}?floorWallDrag=1`,
    frames: 240,
    scope: 'Matched dense pour witness; floorWallDrag is boundary tangential dissipation only',
  };
}

/** QA admission: enable timestep-scaled floor tangential dissipation in liquid-frame.wgsl */
export function enableFloorWallDragWitness(frameSource, { rate = FLOOR_WALL_DRAG_PER_S } = {}) {
  if (frameSource.split(FLOOR_WALL_DRAG_ANCHOR).length !== 2) throw new Error('floor wall drag QA anchor changed');
  const value = Math.fround(rate);
  if (!(value > 0)) return frameSource;
  return frameSource.replace(FLOOR_WALL_DRAG_ANCHOR, `const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = ${value};`);
}

/**
 * CPU mirror of liquidFrameApplyAdmissibleFloorWallDrag for negative controls.
 * Boundary model only: not cohesion, wetting, or conserved visible volume proof.
 */
function floorDragSegmentVelocity(normalPart, tangential, dragT, damp) {
  const scale = 1 - dragT * damp;
  return normalPart.map((n, i) => n + tangential[i] * scale);
}

function floorDragAdmissible(candidate, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
  wallVelocity, bottomVelocity, velTol) {
  if (dot3(candidate, floorN) < -velTol) return false;
  if (wallActive && dot3(sub3(candidate, wallVelocity), wallNormal) < -velTol) return false;
  if (bottomActive && dot3(sub3(candidate, bottomVelocity), bottomNormal) < -velTol) return false;
  return true;
}

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Full-damp reference (pre-segment gate): fails frame when glass constraints reject proposed damp. */
export function applyFloorWallDragLegacyFail({
  position, velocity, dt, tolerance = 1e-6, radius = 0.001,
  floorEnabled = true, floorHeight = 0, floorClearance = 0, rate = 0,
  wallActive = false, bottomActive = false,
  wallNormal = [1, 0, 0], bottomNormal = [0, 1, 0],
  wallVelocity = [0, 0, 0], bottomVelocity = [0, 0, 0],
} = {}) {
  const vec = [velocity.x, velocity.y, velocity.z];
  if (!(dt > 0) || !(rate > 0) || !floorEnabled) return { ok: true, velocity: { ...velocity } };
  if (Math.abs(floorClearance) > tolerance * 8) return { ok: true, velocity: { ...velocity } };
  const floorN = [0, 1, 0];
  const damp = Math.min(1, rate * dt);
  const vn = dot3(vec, floorN);
  const normalPart = floorN.map(n => n * vn);
  const tangential = sub3(vec, normalPart);
  const finalArr = floorDragSegmentVelocity(normalPart, tangential, 1, damp);
  const velTol = 1.1920928955078125e-7 * 8 * Math.max(1, Math.hypot(...finalArr));
  if (!floorDragAdmissible(finalArr, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
    wallVelocity, bottomVelocity, velTol)) return { ok: false, velocity };
  if (position.y - floorHeight - radius < -tolerance) return { ok: false, velocity };
  return { ok: true, velocity: { x: finalArr[0], y: finalArr[1], z: finalArr[2] } };
}

/**
 * CPU mirror of liquidFrameApplyAdmissibleFloorWallDrag for negative controls.
 * Boundary model only: not cohesion, wetting, or conserved visible volume proof.
 */
export function applyFloorWallDragReference({
  position, velocity, dt, tolerance = 1e-6, radius = 0.001,
  floorEnabled = true, floorHeight = 0, floorClearance = 0, rate = 0,
  wallActive = false, bottomActive = false,
  wallNormal = [1, 0, 0], bottomNormal = [0, 1, 0],
  wallVelocity = [0, 0, 0], bottomVelocity = [0, 0, 0],
} = {}) {
  const vec = [velocity.x, velocity.y, velocity.z];
  if (!(dt > 0) || !(rate > 0) || !floorEnabled) return { ok: true, velocity: { ...velocity } };
  if (Math.abs(floorClearance) > tolerance * 8) return { ok: true, velocity: { ...velocity } };
  if (position.y - floorHeight - radius < -tolerance) return { ok: false, velocity };
  const floorN = [0, 1, 0];
  const damp = Math.min(1, rate * dt);
  const vn = dot3(vec, floorN);
  const normalPart = floorN.map(n => n * vn);
  const tangential = sub3(vec, normalPart);
  const fullyDamped = floorDragSegmentVelocity(normalPart, tangential, 1, damp);
  const velTol = 1.1920928955078125e-7 * 8 * Math.max(1, Math.hypot(...vec),
    Math.hypot(...fullyDamped), Math.hypot(...wallVelocity), Math.hypot(...bottomVelocity));
  let dragT = 0;
  if (floorDragAdmissible(fullyDamped, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
    wallVelocity, bottomVelocity, velTol)) {
    dragT = 1;
  } else if (damp > 0) {
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 12; iter++) {
      const mid = (lo + hi) * 0.5;
      const candidate = floorDragSegmentVelocity(normalPart, tangential, mid, damp);
      if (floorDragAdmissible(candidate, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
        wallVelocity, bottomVelocity, velTol)) {
        dragT = mid;
        lo = mid;
      } else hi = mid;
    }
  }
  const finalArr = floorDragSegmentVelocity(normalPart, tangential, dragT, damp);
  if (!floorDragAdmissible(finalArr, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
    wallVelocity, bottomVelocity, velTol)) return { ok: true, velocity: { ...velocity } };
  return { ok: true, velocity: { x: finalArr[0], y: finalArr[1], z: finalArr[2] }, dragT };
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
  let device, runtime, feedbackBuffer, sparseGpu, sparseField;
  const owned = [];
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU unavailable');
    device = await adapter.requestDevice();
    report.adapter = { vendor: adapter.info.vendor, architecture: adapter.info.architecture };
    device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
    const sources = {};
    const params = new URLSearchParams(window.location.search);
    const capillary = params.get('capillary') === '1';
    const floorWallDragEnabled = params.get('floorWallDrag') === '1';
    report.floorWallDrag = { enabled: floorWallDragEnabled, ratePerS: floorWallDragEnabled ? FLOOR_WALL_DRAG_PER_S : 0,
      queries: pourDenseAbQueries({ host: `${location.protocol}//${location.host}` }) };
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
      let text = await response.text();
      if (name === 'frame' && floorWallDragEnabled) text = enableFloorWallDragWitness(text);
      sources[name] = text;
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
        sparseGpuSupport: await sparseGpuWitness(result.simulation.positions, particles, result.simulation.vessel) });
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
        report.rejectedSparseGpuSupport = await sparseGpuWitness(result.simulation.positions, particles, result.simulation.vessel);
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
      sparseField?.destroy();
      owned.forEach(buffer => buffer.destroy()); device.destroy();
      if (retired.some(r => r.status === 'rejected')) report.retirementFailure = true;
    }
    show();
  }
}

if (typeof document !== 'undefined') void run();
