import { createLiquidFluidGpu } from '../rhi/liquid-fluid-gpu.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { surfaceEnergyBoundaryReference } from '../engine/water/surface-energy-boundary-reference.mjs';
import { stageFloorBoundarySamples } from '../engine/water/floor-boundary-samples.mjs';
import { createGlassBoundaryQuadrature } from '../engine/water/glass-boundary-quadrature.mjs';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { assembleWeightedBoundaryEnergyCsr } from '../engine/water/boundary-energy-weighted-source.mjs';
import { rigidBoundaryImpulseReference } from '../engine/water/rigid-boundary-impulse-reference.mjs';
import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';

const report = { phase: 'initializing', cases: [], errors: [] };
const show = () => { document.getElementById('results').textContent = JSON.stringify(report, null, 2); };
let device;
let joltFixture;
const physical = { spacing: .008, epsilon: .05, gammaFV: .072, gammaFB: .031, gammaBV: .092, gammaBF: .047 };
const initial = new Float32Array([0, .3, 0, 7, .012, .3, 0, -7]);
const solid = new Float32Array([0, .29, 0, 0]);
const equal = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
function poseReference(samples, vessel, bodyCount) {
  const result = samples.slice(), n = Math.hypot(...vessel.slice(4, 8));
  const [x, y, z, w] = Array.from(vessel.slice(4, 8), v => v / n);
  for (let i = 0; i < bodyCount; i++) {
    const k = i * 4, [a, b, c] = samples.slice(k, k + 3);
    result[k] = vessel[0] + (1 - 2 * (y*y + z*z)) * a + 2 * (x*y - z*w) * b + 2 * (x*z + y*w) * c;
    result[k+1] = vessel[1] + 2 * (x*y + z*w) * a + (1 - 2 * (x*x + z*z)) * b + 2 * (y*z - x*w) * c;
    result[k+2] = vessel[2] + 2 * (x*z - y*w) * a + 2 * (y*z + x*w) * b + (1 - 2 * (x*x + y*y)) * c;
  }
  return result;
}
try {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable');
  device = await adapter.requestDevice();
  report.deviceLimits = { maxStorageBuffersPerShaderStage: device.limits.maxStorageBuffersPerShaderStage };
  device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
  if (new URLSearchParams(location.search).has('jolt')) {
    const factory = (await import('/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js')).default;
    const { createLiquidJoltAcceptanceFixture } = await import('./liquid-jolt-browser-fixture.mjs');
    let hollowOptions;
    if (new URLSearchParams(location.search).has('hollow')) {
      const { createGlassVesselBody } = await import('../engine/physics/glass-vessel-body.mjs');
      const { createGlassVessel } = await import('../engine/water/vessel.mjs');
      hollowOptions = { createVesselBody: createGlassVesselBody, vessel: createGlassVessel() };
    }
    joltFixture = createLiquidJoltAcceptanceFixture(await factory(), hollowOptions);
  }
  const files = { contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density',
    frame: 'liquid-frame', root: 'liquid-root', boundaryNeighbors: 'liquid-boundary-neighbors',
    boundaryEnergy: 'liquid-surface-energy-boundary', boundaryKick: 'liquid-boundary-kick', boundaryPose: 'liquid-boundary-pose',
    rigidReaction: 'liquid-rigid-reaction' };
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
  report.shaderHashes.weightedBoundaryEnergy = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(assembleWeightedBoundaryEnergyCsr(sources.boundaryEnergy)))), b => b.toString(16).padStart(2, '0')).join('');
  const scene = createGlassLiquidScene();
  for (const name of ['coupled', 'successful-prefix', 'floor-volume', 'updated-boundary', 'empty-then-resume', 'double-pressure-mass', 'no-solids', 'pause', 'edge-budget-rejection',
    'second-csr-rejection', 'sticky-csr-third', 'second-substep-rejection', 'sticky-third-substep', 'failed-then-paused', 'force-overflow',
    'posed-boundary', 'posed-negative-quaternion', 'posed-floor-mixed', 'posed-two-substeps', 'posed-pause', 'posed-invalid-sample',
    'weighted-boundary', 'weighted-posed', 'weighted-glass-volume', 'weighted-updated-boundary', 'weighted-pause',
    'weighted-zero-volume', 'weighted-nan-volume', 'weighted-subnormal-volume', 'weighted-overflow-volume',
    'weighted-second-volume-rejection', 'weighted-sticky-volume-rejection',
    'weighted-small-gamma', 'weighted-large-density-rejection',
    'reaction-body', 'reaction-floor-mixed', 'reaction-glass-volume', 'reaction-two-substeps', 'reaction-moving-pose', 'reaction-pause',
    'reaction-no-body', 'reaction-zero-volume', 'reaction-second-rejection', 'reaction-sticky-pause-rejection']) {
    report.phase = name; show();
    let owner, boundaryBuffer, volumeBuffer, readback, traceBuffer, feedbackQueue;
    try {
      const csrFailure = ['second-csr-rejection', 'sticky-csr-third'].includes(name);
      const reacting = name.startsWith('reaction-');
      const weighted = name.startsWith('weighted-') || reacting;
      const posed = name.startsWith('posed-') || name === 'weighted-posed' || name === 'weighted-glass-volume' || reacting;
      let bodyCount = 1, authoredVolumes;
      const initialVessel = scene.initialVessel.slice();
      let start = initial.slice();
      if (csrFailure) start[4] = .024001;
      let B = name === 'no-solids' ? new Float32Array(0) : name === 'floor-volume'
        ? Float32Array.from(stageFloorBoundarySamples(initial, { spacing: physical.spacing, floorY: .285 }).positions)
        : solid.slice();
      if (posed) {
        initialVessel[1] = Math.fround(.24);
        if (!['posed-two-substeps', 'reaction-moving-pose'].includes(name)) initialVessel.set([0, Math.SQRT1_2, 0, Math.SQRT1_2], 4);
        if (name === 'posed-negative-quaternion') for (let k = 4; k < 8; k++) initialVessel[k] = -initialVessel[k];
        start = poseReference(new Float32Array([.0255, .055, 0, 7, .0175, .055, 0, -7]), initialVessel, 2);
        B = new Float32Array([.0415, .055, 0, -3]);
        if (name === 'posed-floor-mixed' || name === 'reaction-floor-mixed') B = new Float32Array([...B, 0, .281, -.0255, -7]);
        if (name === 'reaction-no-body') { B = new Float32Array([0, .281, -.0255, -7]); bodyCount = 0; }
        if (name === 'posed-invalid-sample') B[0] = NaN;
        if (name === 'weighted-glass-volume' || name === 'reaction-glass-volume') {
          const geometry = createGlassBoundaryQuadrature(createGlassVessel({ height: .06 }));
          B = geometry.positions; authoredVolumes = geometry.volumes; bodyCount = geometry.sampleCount;
          start = poseReference(new Float32Array([.0255, .035, 0, 7, .0175, .035, 0, -7]), initialVessel, 2);
        }
      }
      const dt = ['pause','posed-pause','weighted-pause','reaction-pause'].includes(name) ? 0 : csrFailure || name === 'successful-prefix' || posed ? Math.fround(.004) : Math.fround(1 / 120);
      const density = { ...scene.density, mass: scene.density.mass * (name === 'double-pressure-mass' ? 2 : 1) };
      const parameters = { ...physical, boundaryCapacity: Math.max(1, B.length / 4),
        maxEdges: name === 'edge-budget-rejection' ? 1 : csrFailure ? 5 : ['floor-volume','weighted-glass-volume','reaction-glass-volume'].includes(name) ? 100000 : 64 };
      if (posed) parameters.poseFromVessel = true;
      if (weighted) parameters.weightedVolumes = true;
      if (reacting) parameters.rigidReaction = true;
      if (name === 'weighted-small-gamma' || name === 'weighted-large-density-rejection')
        Object.assign(parameters, { gammaFV: 0, gammaBV: 0, gammaBF: 0,
          gammaFB: name === 'weighted-small-gamma' ? 1e-36 : .03 });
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
      owner.upload(start, originalVelocity, initialVessel, 2);
      device.queue.writeBuffer(owner.velocities, 32, tail);
      boundaryBuffer = device.createBuffer({ size: Math.max(16, B.byteLength), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE | (posed ? 0 : GPUBufferUsage.COPY_SRC) });
      if (B.length) device.queue.writeBuffer(boundaryBuffer, 0, B);
      density.boundary = { positions: boundaryBuffer, count: B.length / 4 };
      if (posed) density.boundary.bodyCount = bodyCount;
      let volumesB;
      if (weighted) {
        const s = Math.fround(physical.spacing), volume = Math.fround(Math.fround(s * s) * s);
        volumesB = authoredVolumes ?? new Float32Array(B.length / 4).fill(.375 * volume);
        if (name === 'weighted-zero-volume' || name === 'reaction-zero-volume') volumesB[0] = 0;
        if (name === 'weighted-nan-volume') volumesB[0] = NaN;
        if (name === 'weighted-subnormal-volume') volumesB[0] = 1e-40;
        if (name === 'weighted-overflow-volume') volumesB[0] = 1e38;
        if (name === 'weighted-small-gamma') volumesB[0] = 10000 * volume;
        if (name === 'weighted-large-density-rejection') volumesB[0] = 1e22 * volume;
        volumeBuffer = device.createBuffer({ size: Math.max(4, volumesB.byteLength),
          usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE });
        if (volumesB.length) device.queue.writeBuffer(volumeBuffer, 0, volumesB);
        density.boundary.volumes = volumeBuffer;
      }
      const packet = scene.initialMotion.slice();
      packet[0] = packet[1] = packet[2] = 0; packet[3] = dt;
      if (posed) {
        packet.set(initialVessel.slice(0, 3), 12); packet.set(initialVessel.slice(0, 3), 20);
        packet.set(initialVessel.slice(4, 8), 16); packet.set(initialVessel.slice(4, 8), 24);
        if (['posed-floor-mixed','reaction-floor-mixed','reaction-no-body'].includes(name)) { packet[11] = .285; packet[15] = packet[23] = 1; }
      }
      if (name === 'floor-volume') { packet[11] = .285; packet[15] = packet[23] = 1; }
      if (name === 'updated-boundary' || name === 'weighted-updated-boundary') {
        owner.stepFrame([packet], density);
        // Reset the fluid, but reuse the adapter's existing GPU allocations.
        owner.upload(start, originalVelocity, initialVessel, 2);
        device.queue.writeBuffer(owner.velocities, 32, tail);
        B[1] = .31; device.queue.writeBuffer(boundaryBuffer, 0, B);
        if (weighted) { volumesB[0] *= .5; device.queue.writeBuffer(volumeBuffer, 0, volumesB); }
      }
      if (name === 'empty-then-resume') {
        owner.stepFrame([packet], density);
        owner.upload(new Float32Array(0), new Float32Array(0), initialVessel, 0);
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
        owner.upload(start, originalVelocity, initialVessel, 2);
        device.queue.writeBuffer(owner.velocities, 32, tail);
      }
      const packets = [packet];
      if (['reaction-two-substeps','reaction-second-rejection','reaction-sticky-pause-rejection'].includes(name)) {
        packets.push(packet.slice());
        if (name === 'reaction-sticky-pause-rejection') { const paused = packet.slice(); paused[3] = 0; packets.push(paused); }
      }
      if (name === 'weighted-second-volume-rejection' || name === 'weighted-sticky-volume-rejection') {
        packets.push(packet.slice());
        if (name === 'weighted-sticky-volume-rejection') { const paused = packet.slice(); paused[3] = 0; packets.push(paused); }
      }
      if (name === 'posed-two-substeps' || name === 'reaction-moving-pose') {
        packet.set([0, Math.SQRT1_2, 0, Math.SQRT1_2], 24); packet[10] = Math.fround(Math.PI / 2);
        const next = packet.slice(); next.set(packet.slice(24, 28), 16); next[10] = 0;
        packets.push(next);
      }
      if (csrFailure) { packets.push(packet.slice()); if (name === 'sticky-csr-third') packets.push(packet.slice()); }
      if (['second-substep-rejection', 'sticky-third-substep', 'failed-then-paused'].includes(name)) {
        const good = packet.slice(); good[3] = .004;
        packets.unshift(good);
        if (name === 'sticky-third-substep') packets.push(good.slice());
        if (name === 'failed-then-paused') { const paused = good.slice(); paused[3] = 0; packets.push(paused); }
      }
      // Capture the actual encoded chain, not a separately replayed simulation.
      const traceStride = 192;
      traceBuffer = device.createBuffer({ size: packets.length * traceStride,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      let energyIndex = 0, commitIndex = 0, poseIndex = 0;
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
              const entries = Object.fromEntries(groups.get(group).entries.map(e => [e.binding, e]));
              const offset = energyIndex++ * traceStride;
              encoder.copyBufferToBuffer(entries[4].resource.buffer, 0, traceBuffer, offset, 16);
              encoder.copyBufferToBuffer(entries[5].resource.buffer, 0, traceBuffer, offset + 16, 32);
              encoder.copyBufferToBuffer(entries[6].resource.buffer, 0, traceBuffer, offset + 48, 32);
            }
            if (descriptor.label === 'liquid-fluid-commitVesselFrame') {
              const offset = commitIndex++ * traceStride;
              encoder.copyBufferToBuffer(owner.status, 0, traceBuffer, offset + 80, 16);
              encoder.copyBufferToBuffer(owner._workingPositions, 0, traceBuffer, offset + 96, 32);
              if (commitIndex === 1 && ['weighted-second-volume-rejection','weighted-sticky-volume-rejection','reaction-second-rejection','reaction-sticky-pause-rejection'].includes(name))
                encoder.clearBuffer(volumeBuffer);
            }
            if (descriptor.label === 'poseBoundarySamples') {
              const entries = groups.get(group).entries, offset = poseIndex++ * traceStride;
              encoder.copyBufferToBuffer(entries[3].resource.buffer, 0, traceBuffer, offset + 128, Math.min(32, B.byteLength));
              encoder.copyBufferToBuffer(entries[2].resource.buffer, 0, traceBuffer, offset + 160, 32);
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
      if (reacting) feedbackQueue = createLiquidRigidFeedbackQueue(device);
      try { result = owner.stepFrame(packets, density, reacting ? { captureReaction: {
        queue: feedbackQueue, ownerGeneration: 7, bodyGeneration: 9, solverFrameGeneration: 5,
      } } : undefined); }
      finally { device.createCommandEncoder = createEncoder; device.createBindGroup = createGroup; }
      readback = device.createBuffer({ size: 752, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(result.positions, 0, readback, 0, 32);
      encoder.copyBufferToBuffer(result.velocities, 0, readback, 32, 64);
      encoder.copyBufferToBuffer(result.vessel, 0, readback, 96, 48);
      encoder.copyBufferToBuffer(result.status, 0, readback, 144, 528);
      encoder.copyBufferToBuffer(result.capillaryStatus, 0, readback, 672, 16);
      if (reacting) encoder.copyBufferToBuffer(result.boundaryReaction.buffer, 0, readback, 704, 48);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const bytes = readback.getMappedRange().slice(0); readback.unmap();
      await traceBuffer.mapAsync(GPUMapMode.READ);
      const traceBytes = traceBuffer.getMappedRange().slice(0); traceBuffer.unmap();
      const trace = packets.map((_, i) => ({
        energy: Array.from(new Uint32Array(traceBytes, i * traceStride, 4)),
        force: Array.from(new Float32Array(traceBytes, i * traceStride + 16, 8)),
        frozenForce: Array.from(new Float32Array(traceBytes, i * traceStride + 48, 8)),
        root: Array.from(new Uint32Array(traceBytes, i * traceStride + 80, 4)),
        positions: Array.from(new Float32Array(traceBytes, i * traceStride + 96, 8)),
        ...(posed ? { posedSamples: Array.from(new Float32Array(traceBytes, i * traceStride + 128, Math.min(8, B.length))),
          vesselPose: Array.from(new Float32Array(traceBytes, i * traceStride + 160, 8)) } : {}),
      }));
      const positions = new Float32Array(bytes, 0, 8), velocities = new Float32Array(bytes, 32, 16);
      const vessel = new Float32Array(bytes, 96, 12), status = new Uint32Array(bytes, 144, 4);
      const energyStatus = new Uint32Array(bytes, 672, 4);
      const reaction = reacting ? { impulse: Array.from(new Float32Array(bytes, 704, 8)), metadata: Array.from(new Uint32Array(bytes, 736, 4)) } : null;
      let joltReaction = null;
      const rejection = /rejection|sticky|overflow|failed-then|invalid-sample|zero-volume|nan-volume|subnormal-volume/.test(name);
      let passed = equal(velocities.slice(8), tail), positionError = 0, velocityError = 0;
      if (rejection || dt === 0) {
        passed &&= equal(positions, start) && equal(velocities.slice(0, 8), originalVelocity)
          && equal(vessel, initialVessel) && (rejection ? status[0] !== 0 : status[0] === 0);
        if (packets.length > 1) passed &&= trace[0].root[0] === 0 && trace[1].root[0] !== 0
          && !equal(trace[0].positions, start) && trace.at(-1).root[0] !== 0;
        if (csrFailure) passed &&= trace[0].energy[0] === 0 && trace[1].energy[0] !== 0
          && equal(trace[1].force, trace[1].frozenForce) && equal(trace[1].force, trace[0].force);
        if (['weighted-second-volume-rejection','weighted-sticky-volume-rejection'].includes(name))
          passed &&= trace[0].energy[0] === 0 && trace[1].energy[0] !== 0
            && equal(trace[1].force, trace[1].frozenForce) && equal(trace[1].force, trace[0].force);
      } else if (name === 'reaction-two-substeps' || name === 'reaction-moving-pose') {
        if (name === 'reaction-moving-pose') passed &&= !equal(trace[0].vesselPose, trace[1].vesselPose);
        passed &&= status[0] === 0 && trace.length === 2 && trace.every(t => t.root[0] === 0);
      } else if (name === 'posed-two-substeps') {
        passed &&= status[0] === 0 && trace.length === 2 && trace.every(t => t.root[0] === 0)
          && equal(trace[0].vesselPose.slice(4), [0, 0, 0, 1])
          && Math.abs(trace[1].vesselPose[5] - Math.SQRT1_2) < 1e-6;
      } else {
        const worldB = posed ? poseReference(B, initialVessel, bodyCount) : B;
        const force = surfaceEnergyBoundaryReference(start, worldB, { ...physical, ...parameters, maxVisits: 512,
          ...(weighted ? { volumesB } : {}) }).forceF;
        for (let i = 0; i < 2; i++) for (let axis = 0; axis < 3; axis++) {
          const offset = i * 4 + axis, expectedV = force[offset] / density.mass * dt;
          positionError = Math.max(positionError, Math.abs(positions[offset] - (start[offset] + expectedV * dt)));
          velocityError = Math.max(velocityError, Math.abs(velocities[offset] - expectedV));
        }
        passed &&= status[0] === 0 && energyStatus[0] === 0 && positionError < 1e-7 && velocityError < 1e-5
          && positions[3] === 7 && positions[7] === -7;
      }
      if (name === 'weighted-small-gamma' || name === 'weighted-large-density-rejection') {
        const expected = surfaceEnergyBoundaryReference(start, B, { ...physical, ...parameters, volumesB }).forceF;
        passed &&= trace[0].energy[0] === 0 && expected.some(v => v !== 0);
        passed &&= trace[0].force.every((v, k) => Math.abs(v - expected[k]) <= Math.max(1e-42, Math.abs(expected[k]) * 1e-4));
      }
      if (posed && !rejection) {
        passed &&= poseIndex === packets.length;
        for (const t of trace) {
          const expected = poseReference(B, t.vesselPose, bodyCount);
          passed &&= t.posedSamples.every((v, k) => k % 4 === 3 ? Object.is(v, expected[k]) : Math.abs(v - expected[k]) < 1e-7);
          if (name === 'posed-floor-mixed') passed &&= equal(t.posedSamples.slice(4), Array.from(B.slice(4)));
        }
      }
      let impulseError = 0, torqueError = 0;
      if (reacting) {
        passed &&= result.boundaryReaction.momentReference === 'solver-origin-v1';
        const snapshot = await result.boundaryReaction.snapshot.read();
        passed &&= snapshot.frameId === result.boundaryReaction.frameId && snapshot.ownerGeneration === 7
          && snapshot.bodyGeneration === 9 && snapshot.accepted === !rejection
          && snapshot.solverFrameGeneration === 5
          && snapshot.momentReference === 'solver-origin-v1'
          && equal(snapshot.linear, reaction.impulse.slice(0, 3))
          && equal(snapshot.angular, reaction.impulse.slice(4, 7));
        if (joltFixture) joltReaction = joltFixture.applySnapshot(snapshot);
        passed &&= equal(reaction.metadata, [result.boundaryReaction.frameId, rejection ? 0 : 1, 1, 0])
          && reaction.impulse[3] === 0 && reaction.impulse[7] === 0;
        if (rejection) passed &&= reaction.impulse.every(v => v === 0);
        else {
          const expected = { linear: [0, 0, 0], angular: [0, 0, 0] };
          for (let i = 0; i < packets.length; i++) {
            const f = i === 0 ? start : new Float32Array(trace[i - 1].positions);
            const b = poseReference(B, trace[i].vesselPose, bodyCount);
            const forces = surfaceEnergyBoundaryReference(f, b, { ...physical, ...parameters, volumesB });
            const impulse = rigidBoundaryImpulseReference(b, new Float64Array([...forces.forceF, ...forces.forceB]),
              { countF: 2, countB: B.length / 4, bodyCount, center: [0, 0, 0], dt: packets[i][3] });
            for (let k = 0; k < 3; k++) { expected.linear[k] += impulse.linear[k]; expected.angular[k] += impulse.angular[k]; }
          }
          impulseError = Math.max(...expected.linear.map((v, k) => Math.abs(v - reaction.impulse[k])));
          torqueError = Math.max(...expected.angular.map((v, k) => Math.abs(v - reaction.impulse[k + 4])));
          passed &&= impulseError < 1e-9 && torqueError < 1e-11;
        }
      }
      report.cases.push({ name, passed, boundaryCount: B.length / 4, status: Array.from(status), energyStatus: Array.from(energyStatus),
        positionError, velocityError, impulseError, torqueError, reaction, joltReaction, trace, positions: Array.from(positions), velocities: Array.from(velocities.slice(0, 8)) });
      if (!passed) throw Error(`Failed ${name}`);
    } finally {
      feedbackQueue?.dispose();
      await device.queue.onSubmittedWorkDone();
      await owner?.dispose(); boundaryBuffer?.destroy(); volumeBuffer?.destroy(); readback?.destroy(); traceBuffer?.destroy();
    }
  }
  if (joltFixture && new URLSearchParams(location.search).has('hollow')) {
    report.glassControl = joltFixture.verifyGrabControls();
  }
  report.phase = report.errors.length ? 'failed' : 'passed';
} catch (error) { report.phase = 'failed'; report.errors.push(String(error.stack ?? error)); }
joltFixture?.dispose();
show();
