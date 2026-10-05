import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassRigidWorld } from '../engine/game/glass-rigid-world.mjs';
import { createGlassRigidFramePlanner } from '../engine/game/glass-rigid-frame.mjs';
import { GLASS_FEEDBACK_BYTES, GLASS_FEEDBACK_OFFSETS, decodeGlassGpuFeedback } from '../engine/game/glass-gpu-feedback.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { createLiquidRigidFeedbackQueue } from '../rhi/liquid-rigid-feedback-queue.mjs';
import { censusLiquidParticles } from '../engine/water/liquid-particle-census.mjs';
import { mergeGlassReactions } from '../engine/game/glass-reaction-merge.mjs';
import { SPARSE_GLASS_FEEDBACK_BYTES, SPARSE_GLASS_FEEDBACK_OFFSETS,
  decodeSparseGlassGpuFeedback } from '../engine/game/glass-sparse-feedback.mjs';

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });
const CHECKPOINTS = Object.freeze([0, .75, 2.75, 4, 5]);

/** Authored coupled pour: real Jolt grab velocities, not pose teleport. */
export function coupledPourIntent(time) {
  if (!Number.isFinite(time) || time < 0) throw RangeError('coupled pour time must be finite and nonnegative');
  if (time < .75) {
    return { active: true, linearVelocity: { x: 0, y: .12, z: 0 }, angularVelocity: { ...ZERO } };
  }
  if (time < 2.75) {
    return { active: true, linearVelocity: { ...ZERO }, angularVelocity: { x: 0, y: 0, z: -Math.PI / 4 } };
  }
  return { active: true, linearVelocity: { ...ZERO }, angularVelocity: { ...ZERO } };
}

function nearCheckpoint(clock, targets, dt) {
  return targets.find(t => Math.abs(clock - t) <= dt * .5 + 1e-12);
}

async function particleCensus(device, simulation, scene, owned, routing = null) {
  const count = scene.count;
  const buffer = device.createBuffer({
    size: count * 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  owned.push(buffer);
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(simulation.positions, 0, buffer, 0, count * 16);
  encoder.copyBufferToBuffer(simulation.velocities, 0, buffer, count * 16, count * 16);
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  let positions, velocities;
  try {
    const data = buffer.getMappedRange().slice(0);
    positions = new Float32Array(data, 0, count * 4);
    velocities = new Float32Array(data, count * 16, count * 4);
  } finally { buffer.unmap(); }
  const census = censusLiquidParticles({ positions, velocities, count, floorY: scene.floorY,
    radiusM: scene.radius, toleranceM: scene.tolerance, supportRadiusM: scene.surface.support,
    particleMassKg: scene.density.mass, particleVolumeM3: scene.surface.particleVolume });
  return routing ? { ...census, renderOwnership: await routing.sample(simulation) } : census;
}

async function run() {
  const output = document.getElementById('results');
  const report = {
    kind: 'glass-coupled-pour-browser-v1',
    phase: 'initializing',
    completed: false,
    rejected: false,
    checkpoints: [],
    consoleGpuErrors: [],
    errors: [],
  };
  const show = () => { output.textContent = JSON.stringify(report, null, 2); };
  let device, runtime, reactionQueue, capillaryQueue, rigid, feedbackBuffer, scene, routing, intentionalDestroy = false;
  const owned = [];
  const pendingMaps = [];
  const trackMap = promise => { pendingMaps.push(promise); return promise; };

  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU unavailable');
    device = await adapter.requestDevice();
    report.adapter = { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture };
    device.addEventListener('uncapturederror', e => {
      report.consoleGpuErrors.push(e.error?.message ?? String(e.error));
      show();
    });
    device.lost.then(info => {
      if (intentionalDestroy && info.reason === 'destroyed') return;
      report.consoleGpuErrors.push(`GPU lost: ${info.message}`);
      show();
    });

    const filenames = {
      contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density',
      frame: 'liquid-frame', root: 'liquid-root', surface: 'liquid-surface',
      contactImpulse: 'liquid-contact-impulse',
    };
    const implicitEnabled=new URLSearchParams(location.search).get('implicit')==='1';
    const sparseEnabled=new URLSearchParams(location.search).get('surface')==='sparse';
    const feedbackBytes=sparseEnabled?SPARSE_GLASS_FEEDBACK_BYTES:GLASS_FEEDBACK_BYTES;
    const feedbackOffsets=sparseEnabled?SPARSE_GLASS_FEEDBACK_OFFSETS:GLASS_FEEDBACK_OFFSETS;
    const decodeFeedback=sparseEnabled?decodeSparseGlassGpuFeedback:decodeGlassGpuFeedback;
    report.surfaceModel=sparseEnabled?'sparse-geometric':'density';
    const mixedEnabled=!implicitEnabled&&new URLSearchParams(location.search).get('boundary')==='1';
    const boundaryEnabled=mixedEnabled||implicitEnabled;
    report.mixedBoundary=mixedEnabled;
    report.implicitBoundary=implicitEnabled;
    if(boundaryEnabled)Object.assign(filenames,{boundaryEnergy:'liquid-surface-energy-boundary',
      boundaryKick:'liquid-boundary-kick',boundaryPose:'liquid-boundary-pose',rigidReaction:'liquid-rigid-reaction',
      floorBoundary:'liquid-floor-boundary'});
    if(mixedEnabled)Object.assign(filenames,{boundaryNeighbors:'liquid-boundary-neighbors',boundaryCounts:'liquid-boundary-count'});
    if(implicitEnabled)filenames.implicitFloor='liquid-implicit-floor';
    if(sparseEnabled)Object.assign(filenames,{sparseSupport:'liquid-sparse-support',
      sparseGeometric:'liquid-sparse-geometric',geometricField:'liquid-geometric-field'});
    const sources = {};
    report.shaderHashes = {};
    for (const [name, file] of Object.entries(filenames)) {
      const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      sources[name] = await response.text();
      const hash = await crypto.subtle.digest(
        'SHA-256', new TextEncoder().encode(sources[name].replaceAll('\r\n', '\n')),
      );
      report.shaderHashes[name] = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    }

    scene = createGlassLiquidScene();
    if (new URLSearchParams(location.search).get('routeFilm') === '1') {
      const source = await fetch('./../shaders/compute/liquid-film-routing.wgsl', { cache: 'no-store' });
      if (!source.ok) throw Error('film routing shader unavailable');
      const { createFilmRoutingWitness } = await import('./liquid-film-routing-browser-support.mjs');
      routing = await createFilmRoutingWitness(device, scene, await source.text());
    }
    const dt = scene.fixedStep;
    report.dt = dt;
    report.count = scene.count;
    report.authoredVolumeM3 = scene.count * scene.surface.particleVolume;
    const duration = Number(new URLSearchParams(location.search).get('duration') ?? 5);
    if (!Number.isInteger(duration) || duration < 5 || duration > 10)
      throw RangeError('pour witness duration must be an integer from5 to10seconds');
    report.durationS = duration;
    report.steps = Math.round(duration / dt);

    runtime = await createGlassLiquidRuntime(device, scene, sources, {
      ...scene.surfaceRuntime,
      contactReaction: true,
      contactImpulse: true,
      densityContactReaction: true,
      mixedBoundary:mixedEnabled,
      implicitBoundary:implicitEnabled,
      ...(sparseEnabled?{surfaceModel:'sparse-geometric',sparsePrototype:true,
        growDomain:false,fitSurfaceDomain:false}:{}),
    });
    await runtime.initialized;

    const factory = (await import('/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js')).default;
    const Jolt = await factory();
    rigid = createGlassRigidWorld({
      Jolt, scene, createPlanner: createGlassRigidFramePlanner, reactionFeedback: true,
    });
    reactionQueue = createLiquidRigidFeedbackQueue(device, { capacity: 1 });
    if(boundaryEnabled)capillaryQueue=createLiquidRigidFeedbackQueue(device,{capacity:1});

    feedbackBuffer = device.createBuffer({
      size: feedbackBytes,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    owned.push(feedbackBuffer);

    async function readFeedback(simulation,boundaryDiagnostics=null) {
      const encoder = device.createCommandEncoder({ label: 'coupled-pour-feedback' });
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, feedbackBuffer, feedbackOffsets.header, sparseEnabled?64:32);
      encoder.copyBufferToBuffer(runtime.renderData.field, 64, feedbackBuffer, feedbackOffsets.pose, 48);
      encoder.copyBufferToBuffer(simulation.status, 0, feedbackBuffer, feedbackOffsets.root, 4);
      encoder.copyBufferToBuffer(runtime.renderData.status, 0, feedbackBuffer, feedbackOffsets.surface, 16);
      device.queue.submit([encoder.finish()]);
      await trackMap(feedbackBuffer.mapAsync(GPUMapMode.READ));
      try {
        const bytes = feedbackBuffer.getMappedRange().slice(0);
        try {
          return decodeFeedback(bytes, runtime.renderData.feedbackOptions);
        } catch (error) {
          if(boundaryDiagnostics?.mode==='implicit'){
            const diagnostics=device.createBuffer({size:16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});owned.push(diagnostics);
            const copy=device.createCommandEncoder();copy.copyBufferToBuffer(boundaryDiagnostics.energyStatus,0,diagnostics,0,16);
            device.queue.submit([copy.finish()]);await trackMap(diagnostics.mapAsync(GPUMapMode.READ));
            report.boundaryFailure={mode:'implicit',energy:Array.from(new Uint32Array(diagnostics.getMappedRange().slice(0)))};
            diagnostics.unmap();
          }else if(boundaryDiagnostics){
            const diagnostics=device.createBuffer({size:48,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});owned.push(diagnostics);
            const copy=device.createCommandEncoder();copy.copyBufferToBuffer(boundaryDiagnostics.floorStatus,0,diagnostics,0,16);
            copy.copyBufferToBuffer(boundaryDiagnostics.energyStatus,0,diagnostics,16,16);device.queue.submit([copy.finish()]);
            const extra=device.createCommandEncoder();extra.copyBufferToBuffer(boundaryDiagnostics.selectionCounter,0,diagnostics,32,4);
            device.queue.submit([extra.finish()]);
            await trackMap(diagnostics.mapAsync(GPUMapMode.READ));
            const words=new Uint32Array(diagnostics.getMappedRange().slice(0));diagnostics.unmap();
            report.boundaryFailure={floor:Array.from(words.slice(0,4)),energy:Array.from(words.slice(4,8)),
              uniqueCandidates:words[8],sampleCapacity:scene.mixedBoundary.floorCapacity};
          }
          report.rejectedFeedback = {
            header: Array.from(new Uint32Array(bytes, 0, sparseEnabled?16:8)),
            root: new Uint32Array(bytes, feedbackOffsets.root, 1)[0],
            surface: Array.from(new Uint32Array(bytes, feedbackOffsets.surface, 4)),
          };
          throw error;
        }
      } finally { feedbackBuffer.unmap(); }
    }

    function checkpoint(label, feedback, reactionMetrics, snap) {
      report.checkpoints.push({
        label,
        clock: feedback.clock,
        nodeCount: feedback.nodeCount,
        tileCount: feedback.tileCount,
        pose: { position: feedback.position, orientation: feedback.orientation },
        reaction: reactionMetrics ? {
          applied: reactionMetrics.applied,
          frameId: reactionMetrics.frameId,
          linear: reactionMetrics.linear,
          angular: reactionMetrics.angular,
        } : null,
        body: snap ? {
          position: snap.position,
          orientation: snap.orientation,
          linearVelocity: snap.linearVelocity,
          angularVelocity: snap.angularVelocity,
        } : null,
        scope: 'Physical/field witness; not optical mass or gameplay FPS',
      });
      show();
    }

    // Initial published field uses the selected producer ABI and a zero root slot.
    {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, feedbackBuffer, feedbackOffsets.header, sparseEnabled?64:32);
      encoder.copyBufferToBuffer(runtime.renderData.field, 64, feedbackBuffer, feedbackOffsets.pose, 48);
      encoder.copyBufferToBuffer(runtime.renderData.status, 0, feedbackBuffer, feedbackOffsets.surface, 16);
      device.queue.submit([encoder.finish()]);
      await trackMap(feedbackBuffer.mapAsync(GPUMapMode.READ));
      let initial;
      try {
        const bytes = feedbackBuffer.getMappedRange().slice(0);
        new Uint32Array(bytes)[feedbackOffsets.root / 4] = 0;
        initial = decodeFeedback(bytes, runtime.renderData.feedbackOptions);
      } finally { feedbackBuffer.unmap(); }
      checkpoint('0s', initial, null, rigid.getSnapshot());
    }

    let clock = 0;
    const runStarted=performance.now();
    report.phase = 'simulating';
    for (let step = 0; step < report.steps; step++) {
      report.step = step;
      report.simTime = step * dt;
      const intent = coupledPourIntent(step * dt);
      let plan = null;
      let reactionTicket = null;
      let capillaryTicket = null;
      let simulation = null;
      let phase = 'prepare';
      try {
        plan = rigid.prepare(intent, dt);
        const packets = plan.packets;
        phase = 'submit';
        const result = runtime.submitFrame(packets, {
          captureContactReaction: { queue: reactionQueue, ...rigid.reactionCapture },
          ...(capillaryQueue?{captureReaction:{queue:capillaryQueue,...rigid.reactionCapture}}:{}),
        });
        simulation = result.simulation;
        reactionTicket = simulation.contactReaction?.impulse?.snapshot ?? null;
        capillaryTicket=simulation.boundaryReaction?.snapshot??null;
        phase = 'validate-publication';
        const [, feedback, contact, capillary] = await Promise.all([
          result.render.completion,
          readFeedback(simulation,result.boundaryDiagnostics),
          reactionTicket ? trackMap(reactionTicket.read()) : Promise.resolve(null),
          capillaryTicket?trackMap(capillaryTicket.read()):Promise.resolve(null),
          result.boundaryCompletion,
        ]);
        const reaction=capillaryQueue?mergeGlassReactions(contact,capillary):contact;
        const advance = packets.reduce((sum, packet) => sum + packet[3], 0);
        if (Math.abs(feedback.clock - clock - advance) > Math.max(1e-7, Math.abs(clock) * 2 ** -40)) {
          throw new Error(`GPU clock mismatch: published=${feedback.clock} expected=${clock + advance}`);
        }
        if (!reaction || reaction.accepted !== true) {
          report.rejectedReaction = reaction;
          throw new Error('contact reaction rejected or missing');
        }
        phase = 'commit';
        plan.commit({ position: feedback.position, orientation: feedback.orientation });
        plan = null;
        phase = 'reaction';
        const metrics = rigid.applyReaction(reaction);
        clock = feedback.clock;
        report.wallTimeS=(performance.now()-runStarted)/1000;report.simulationRate=clock/report.wallTimeS;
        const mark = nearCheckpoint(clock, CHECKPOINTS.slice(1), dt);
        if (mark !== undefined) {
          checkpoint(`${mark}s`, feedback, metrics, rigid.getSnapshot());
          phase = 'census';
          report.checkpoints.at(-1).particles = await particleCensus(device, simulation, scene, owned, routing);
          show();
        }
      } catch (error) {
        try { plan?.cancel(); } catch (cancelError) {
          report.errors.push(`cancel: ${cancelError.message}`);
        }
        report.phase = 'rejected';
        report.rejected = true;
        report.completed = false;
        report.failure = error.message ?? String(error);
        report.firstRejection = {
          step,
          simTime: step * dt,
          solverClock: clock,
          phase,
          message: report.failure,
          rejectedFeedback: report.rejectedFeedback ?? null,
          rejectedReaction: report.rejectedReaction ?? null,
        };
        if (simulation) {
          try {
            report.particleCensus = await particleCensus(device, simulation, scene, owned, routing);
            report.firstRejection.particleCensus = report.particleCensus;
          } catch (censusError) {
            report.errors.push(`census: ${censusError.message}`);
          }
        }
        throw error;
      } finally {
        reactionTicket?.cancel();
        capillaryTicket?.cancel();
      }
    }

    report.phase = 'completed';
    report.completed = true;
    report.rejected = false;
    report.scope = 'Actual fluid+Jolt staggered contact/density J/K pour; not optical, puddle, volume, native, or FPS acceptance';
  } catch (error) {
    if (typeof error?.retireResources === 'function') {
      try { await error.retireResources(); }
      catch (failure) { report.errors.push(`initialization retirement: ${failure.message}`); }
    }
    if (report.phase !== 'rejected') {
      report.phase = 'rejected';
      report.rejected = true;
      report.completed = false;
      report.failure = error.message ?? String(error);
      if (!report.firstRejection) {
        report.firstRejection = {
          step: report.step ?? null,
          simTime: report.simTime ?? null,
          solverClock: null,
          phase: 'rejected',
          message: report.failure,
          rejectedFeedback: report.rejectedFeedback ?? null,
        };
      }
    }
    report.errors.push(String(error.stack ?? error));
  } finally {
    try {
      await Promise.allSettled(pendingMaps);
      if (device) await device.queue.onSubmittedWorkDone().catch(e => report.errors.push(String(e)));
    } catch (fenceError) { report.errors.push(String(fenceError)); }
    try { routing?.destroy(); } catch (e) { report.errors.push(`routing.destroy: ${e.message}`); }
    try { if (runtime) await runtime.dispose(); } catch (e) { report.errors.push(`runtime.dispose: ${e.message}`); }
    try { reactionQueue?.dispose(); } catch (e) { report.errors.push(`queue.dispose: ${e.message}`); }
    try { capillaryQueue?.dispose(); } catch (e) { report.errors.push(`capillaryQueue.dispose: ${e.message}`); }
    try { rigid?.dispose(); } catch (e) { report.errors.push(`rigid.dispose: ${e.message}`); }
    for (const buffer of owned) {
      try { buffer.destroy(); } catch { /* mapping race */ }
    }
    intentionalDestroy = true;
    try { device?.destroy(); } catch (e) { report.errors.push(`device.destroy: ${e.message}`); }
    if ((report.consoleGpuErrors.length || report.errors.length) && report.completed) {
      report.phase = 'rejected';
      report.rejected = true;
      report.completed = false;
    }
    show();
  }
}

if (typeof document !== 'undefined') void run();
