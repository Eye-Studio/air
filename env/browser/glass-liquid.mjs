import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { packGlassViewCamera } from '../../engine/game/glass-view-camera.mjs';
import { createGlassLiquidRuntime } from '../../rhi/glass-liquid-runtime.mjs';
import { createGlassLiquidView } from '../../rhi/glass-liquid-view.mjs';
import { mapVesselControls } from '../../engine/water/vessel-controls.mjs';
import { prepareGlassControlFrame } from '../../engine/game/glass-control-frame.mjs';
import { createGlassRigidWorld } from '../../engine/game/glass-rigid-world.mjs';
import { createLiquidRigidFeedbackQueue } from '../../rhi/liquid-rigid-feedback-queue.mjs';
import { GLASS_FEEDBACK_BYTES, GLASS_FEEDBACK_OFFSETS, decodeGlassGpuFeedback } from '../../engine/game/glass-gpu-feedback.mjs';
import { SPARSE_GLASS_FEEDBACK_BYTES, SPARSE_GLASS_FEEDBACK_OFFSETS, decodeSparseGlassGpuFeedback } from '../../engine/game/glass-sparse-feedback.mjs';
import {
  beginGlassPointerActivity,
  clearGlassPointerActivity,
  createGlassHostLifetime,
  releaseGlassPointerButton,
} from './glass-liquid-lifetime.mjs';

function resolveGlassLiquidHostMode(search) {
  const query = search instanceof URLSearchParams ? search : new URLSearchParams(String(search ?? ''));
  const rigidEnabled = query.get('glassRigid') === '1';
  const boundaryEnabled = query.get('glassBoundary') === '1';
  const capillaryEnabled = query.get('glassCapillary') === '1';
  const implicitBoundary = query.get('glassFloor') === 'implicit';
  const sparseEnabled = query.get('glassSurface') === 'sparse';
  if (boundaryEnabled && !rigidEnabled) throw new Error('glassBoundary=1 requires glassRigid=1');
  if (boundaryEnabled && capillaryEnabled) throw new Error('glassBoundary=1 is mutually exclusive with glassCapillary=1');
  if (implicitBoundary && (!boundaryEnabled || !rigidEnabled))
    throw new Error('glassFloor=implicit requires glassBoundary=1 and glassRigid=1');
  if (implicitBoundary && capillaryEnabled)
    throw new Error('glassFloor=implicit is mutually exclusive with glassCapillary=1');
  return Object.freeze({ rigidEnabled, boundaryEnabled, capillaryEnabled, implicitBoundary, sparseEnabled });
}

function glassLiquidComputeFilenames(mode) {
  const filenames = {
    contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density',
    frame: 'liquid-frame', root: 'liquid-root', surface: 'liquid-surface',
  };
  if (mode.rigidEnabled) filenames.contactImpulse = 'liquid-contact-impulse';
  if (mode.sparseEnabled) Object.assign(filenames, {
    sparseSupport: 'liquid-sparse-support', sparseGeometric: 'liquid-sparse-geometric',
    geometricField: 'liquid-geometric-field',
  });
  if (mode.capillaryEnabled) Object.assign(filenames, { energy: 'liquid-surface-energy', kick: 'liquid-capillary-kick' });
  if (mode.implicitBoundary) Object.assign(filenames, {
    boundaryEnergy: 'liquid-surface-energy-boundary', boundaryKick: 'liquid-boundary-kick',
    boundaryPose: 'liquid-boundary-pose', rigidReaction: 'liquid-rigid-reaction',
    floorBoundary: 'liquid-floor-boundary', implicitFloor: 'liquid-implicit-floor',
  });
  else if (mode.boundaryEnabled) Object.assign(filenames, {
    boundaryNeighbors: 'liquid-boundary-neighbors', boundaryEnergy: 'liquid-surface-energy-boundary',
    boundaryKick: 'liquid-boundary-kick', boundaryPose: 'liquid-boundary-pose',
    rigidReaction: 'liquid-rigid-reaction', floorBoundary: 'liquid-floor-boundary',
    boundaryCounts: 'liquid-boundary-count',
  });
  return filenames;
}

function glassLiquidRuntimeOptions(scene, mode, extra = {}) {
  return {
    ...scene?.surfaceRuntime,
    ...(mode.rigidEnabled ? { contactReaction: true, contactImpulse: true, densityContactReaction: true } : {}),
    ...(mode.implicitBoundary ? { implicitBoundary: true } : mode.boundaryEnabled ? { mixedBoundary: true } : {}),
    ...(mode.sparseEnabled ? {
      surfaceModel: 'sparse-geometric', sparsePrototype: true, fitSurfaceDomain: false, growDomain: false,
    } : {}),
    ...extra,
  };
}

function applyGlassLiquidQueryTransition(url, action) {
  const next = url instanceof URL ? new URL(url.href) : new URL(String(url), 'https://air.invalid/');
  const params = next.searchParams;
  if (action === 'disable-rigid') {
    params.delete('glassRigid');
    params.delete('glassBoundary');
    params.delete('glassFloor');
  } else if (action === 'enable-rigid') params.set('glassRigid', '1');
  else if (action === 'disable-boundary') {
    params.delete('glassBoundary');
    params.delete('glassFloor');
  } else if (action === 'enable-boundary') {
    params.set('glassBoundary', '1');
    params.set('glassRigid', '1');
    params.delete('glassCapillary');
  } else if (action === 'floor-implicit') {
    params.set('glassFloor', 'implicit');
    params.set('glassBoundary', '1');
    params.set('glassRigid', '1');
    params.delete('glassCapillary');
  } else if (action === 'floor-explicit') params.delete('glassFloor');
  else throw new RangeError('unknown glass host query action');
  return next;
}

async function start() {
  if (sessionStorage.getItem('glActiveScene') !== 'glass-liquid') return;
  const status = document.createElement('div'); status.id = 'glassLiquidStatus';
  Object.assign(status.style, { position: 'fixed', left: '12px', top: '12px', color: 'white', background: '#161b22e8', padding: '12px', maxWidth: '580px', font: '14px monospace', zIndex: 30 });
  document.body.append(status);
  const show = text => { status.textContent = text; };
  const life = createGlassHostLifetime();
  // Teardown must observe partial GPU/fetch init; register before the first await.
  life.attachPageLifecycle(window);
  show('Стакан: загрузка общих GPU-шейдеров…');
  try {
    if (!isSecureContext || !navigator.gpu) throw new Error('Для WebGPU требуется доверенный HTTPS и поддерживающий его браузер');
    life.throwIfStopped();
    const query = new URLSearchParams(window.location.search);
    const profileGpu = query.get('glassProfile') === '1';
    const { rigidEnabled, boundaryEnabled, capillaryEnabled, implicitBoundary, sparseEnabled } = resolveGlassLiquidHostMode(query);
    const adapter = await navigator.gpu.requestAdapter();
    life.throwIfStopped();
    if (!adapter) throw new Error('WebGPU adapter unavailable');
    const requiredFeatures = profileGpu && adapter.features?.has('timestamp-query') ? ['timestamp-query'] : [];
    const device = await adapter.requestDevice({ requiredFeatures });
    life.own({ device });
    life.throwIfStopped();
    let fatal = null, paused = false;
    device.addEventListener('uncapturederror', event => { fatal = event.error.message; });
    device.lost.then(info => { fatal = `GPU lost: ${info.message}`; });
    const filenames = glassLiquidComputeFilenames({
      rigidEnabled, boundaryEnabled, capillaryEnabled, implicitBoundary, sparseEnabled,
    });
    const sources = {};
    for (const [name, file] of Object.entries(filenames)) {
      const response = await fetch(`/shaders/compute/${file}.wgsl`, { signal: life.signal });
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      sources[name] = await response.text();
      life.throwIfStopped();
    }
    const scene = createGlassLiquidScene({ surfaceTension: capillaryEnabled });
    const runtime = await createGlassLiquidRuntime(device, scene, sources, glassLiquidRuntimeOptions(scene, {
      rigidEnabled, boundaryEnabled, capillaryEnabled, implicitBoundary, sparseEnabled,
    }, { signal: life.signal }));
    life.own({ runtime });
    life.throwIfStopped();
    await runtime.initialized;
    life.throwIfStopped();
    const feedbackOffsets=sparseEnabled?SPARSE_GLASS_FEEDBACK_OFFSETS:GLASS_FEEDBACK_OFFSETS;
    const feedbackDecoder=sparseEnabled?decodeSparseGlassGpuFeedback:decodeGlassGpuFeedback;
    const readback = device.createBuffer({ size: sparseEnabled?SPARSE_GLASS_FEEDBACK_BYTES:GLASS_FEEDBACK_BYTES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    life.own({ readback });
    async function feedback(simulation = null) {
      if (life.stopped) throw Object.assign(new Error('glass host stopped'), { name: 'AbortError' });
      const encoder = device.createCommandEncoder({ label: 'glass coherent feedback' });
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, readback, feedbackOffsets.header, sparseEnabled?64:32);
      encoder.copyBufferToBuffer(runtime.renderData.field, 64, readback, feedbackOffsets.pose, 48);
      if (simulation) encoder.copyBufferToBuffer(simulation.status, 0, readback, feedbackOffsets.root, 4);
      encoder.copyBufferToBuffer(runtime.renderData.status, 0, readback, feedbackOffsets.surface, 16);
      device.queue.submit([encoder.finish()]);
      const mapped = readback.mapAsync(GPUMapMode.READ);
      life.trackMap(mapped);
      await mapped;
      try { return feedbackDecoder(readback.getMappedRange(), runtime.renderData.feedbackOptions); }
      finally { readback.unmap(); }
    }
    // A fence confirms execution, not successful publication. Validate before drawing.
    let publishedNodes = (await life.trackPending(feedback())).nodeCount;
    let rigid = null;
    let reactionQueue = null;
    let capillaryQueue = null;
    if (rigidEnabled) {
      const factory = (await import('/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js')).default;
      const Jolt = await factory();
      life.throwIfStopped();
      const { createGlassRigidFramePlanner } = await import('../../engine/game/glass-rigid-frame.mjs');
      rigid = createGlassRigidWorld({ Jolt, scene, createPlanner: createGlassRigidFramePlanner, reactionFeedback:true });
      life.own({ rigid });
      reactionQueue = createLiquidRigidFeedbackQueue(device,{capacity:1});
      life.own({reactionQueue});
      if (boundaryEnabled) {
        capillaryQueue = createLiquidRigidFeedbackQueue(device,{capacity:1});
        life.own({capillaryQueue});
      }
    }
    life.throwIfStopped();
    const canvas = document.getElementById('glcanvas'), context = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    life.own({ context });
    const renderer = await createGlassLiquidView(device, runtime.renderData.field, window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({ floorY: scene.floorY,
      surfaceModel:runtime.renderData.surfaceModel }), format, { profileGpu,surfaceModel:runtime.renderData.surfaceModel,
        ...(sparseEnabled?{status:runtime.renderData.status}:{}) });
    life.own({ renderer });
    life.throwIfStopped();
    const quality = document.createElement('select');
    for (const size of [256, 512, 1024]) { const option = document.createElement('option'); option.value = String(size); option.textContent = `GPU-прототип: максимум ${size}px`; quality.append(option); }
    Object.assign(quality.style, { position: 'fixed', top: '150px', left: '12px', zIndex: 30 });
    document.body.append(quality);
    const physicsToggle = document.createElement('button');
    physicsToggle.textContent = rigid ? 'Физика: Jolt + реакция воды (эксперимент)' : 'Включить Jolt + реакцию воды (эксперимент)';
    physicsToggle.title = 'Полый стакан, гравитация и контакт с полом. Реакция контактов воды подключена; полноценное давление и скорость ещё проверяются.';
    Object.assign(physicsToggle.style, { position: 'fixed', top: '180px', left: '12px', zIndex: 30 });
    physicsToggle.onclick = () => {
      window.location.assign(applyGlassLiquidQueryTransition(window.location.href, rigid ? 'disable-rigid' : 'enable-rigid').href);
    };
    document.body.append(physicsToggle);
    const boundaryToggle = document.createElement('button');
    boundaryToggle.textContent = boundaryEnabled ? 'Граница: стекло + пол (эксперимент)' : 'Включить границу стекло + пол (эксперимент)';
    boundaryToggle.title = 'Смешанная граница стекла и пола. Нужен Jolt; старый capillary-kick несовместим. Не включено по умолчанию.';
    Object.assign(boundaryToggle.style, { position: 'fixed', top: '210px', left: '12px', zIndex: 30 });
    boundaryToggle.onclick = () => {
      window.location.assign(applyGlassLiquidQueryTransition(window.location.href, boundaryEnabled ? 'disable-boundary' : 'enable-boundary').href);
    };
    document.body.append(boundaryToggle);
    const floorToggle = document.createElement('button');
    floorToggle.textContent = implicitBoundary
      ? 'Пол: неявный (эксперимент, не релиз)'
      : 'Пол: явные воксели (обычный эксперимент)';
    floorToggle.title = implicitBoundary
      ? 'Неявный пол — отдельный экспериментальный корень. Нужны glassBoundary=1 и glassRigid=1. Не выпуск и не замена явной границы по умолчанию.'
      : 'Явные воксели пола остаются режимом по умолчанию при glassBoundary=1. Неявный пол — отдельный opt-in, не релиз.';
    Object.assign(floorToggle.style, { position: 'fixed', top: '240px', left: '12px', zIndex: 30 });
    floorToggle.onclick = () => {
      window.location.assign(applyGlassLiquidQueryTransition(
        window.location.href, implicitBoundary ? 'floor-explicit' : 'floor-implicit',
      ).href);
    };
    document.body.append(floorToggle);
    const keys = {};
    const pointers = {
      pointerId: null,
      primary: { dx: 0, dy: 0, dragging: false },
      alternate: { dx: 0, dy: 0, dragging: false },
      wheel: 0,
    };
    document.addEventListener('keydown', e => { if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); keys[e.code] = true; if (e.code === 'Space' && !e.repeat) paused = !paused; if (e.code === 'KeyR') location.reload(); });
    document.addEventListener('keyup', e => { keys[e.code] = false; });
    window.addEventListener('blur', () => { for (const k of Object.keys(keys)) keys[k] = false; clearGlassPointerActivity(pointers); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      if (beginGlassPointerActivity(pointers, e.button, e.pointerId)) canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointerup', e => { releaseGlassPointerButton(pointers, e.button, e.pointerId); });
    for (const event of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(event, e => {
      if (e.pointerId === pointers.pointerId) clearGlassPointerActivity(pointers);
    });
    canvas.addEventListener('pointermove', e => {
      if (e.pointerId !== pointers.pointerId) return;
      // Mouse chord releases do not always emit pointerup until the last button.
      if (!(e.buttons & 1)) releaseGlassPointerButton(pointers, 0, e.pointerId);
      if (!(e.buttons & 2)) releaseGlassPointerButton(pointers, 2, e.pointerId);
      if (pointers.primary.dragging) { pointers.primary.dx += e.movementX; pointers.primary.dy += e.movementY; }
      if (pointers.alternate.dragging) { pointers.alternate.dx += e.movementX; pointers.alternate.dy += e.movementY; }
    });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      pointers.wheel += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1);
    }, { passive: false });
    let pending = false, renderPending = false, last = performance.now(), frames = 0, fpsStart = last, fps = 0, clock = 0;
    let elapsed = 0, dropped = 0, updateMs = 0, renderMs = 0;
    const timings = { render: [], update: [], gpuView: [] };
    let timingGeneration = 0;
    const sample = (series, value) => { series.push(value); if (series.length > 120) series.shift(); };
    const summary = series => {
      const sorted = series.slice().sort((a, b) => a - b);
      return { n: sorted.length, median: sorted[Math.floor(sorted.length / 2)] ?? null,
        p95: sorted[Math.max(0, Math.ceil(sorted.length * .95) - 1)] ?? null };
    };
    async function simulate(dt) {
      pending = true;
      const started = performance.now();
      const generation = timingGeneration;
      let rigidPlan = null;
      let reactionTicket = null;
      let capillaryTicket = null;
      try {
        if (life.stopped) return;
        const intent = mapVesselControls({
          active: !rigid || Object.entries(keys).some(([key, held]) => key.startsWith('Arrow') && held)
            || pointers.primary.dragging || pointers.alternate.dragging || pointers.wheel !== 0, dt,
          keys: { ...keys, Shift: keys.ShiftLeft || keys.ShiftRight },
          primaryPointer: { ...pointers.primary },
          alternatePointer: { ...pointers.alternate },
          wheel: { dy: pointers.wheel },
          orientation: scene.vessel.pose.orientation,
        });
        pointers.primary.dx = pointers.primary.dy = pointers.alternate.dx = pointers.alternate.dy = pointers.wheel = 0;
        rigidPlan = rigid?.prepare(intent, dt) ?? null;
        const packets = rigidPlan?.packets ?? prepareGlassControlFrame(scene, intent, dt);
        const capture = rigid ? {captureContactReaction:{
          queue:reactionQueue,...rigid.reactionCapture,
        }} : {};
        if (rigid && boundaryEnabled) capture.captureReaction = {
          queue: capillaryQueue, ...rigid.reactionCapture,
        };
        const result = runtime.submitFrame(packets, capture);
        reactionTicket = result.simulation.contactReaction?.impulse?.snapshot ?? null;
        capillaryTicket = result.simulation.boundaryReaction?.snapshot ?? null;
        // Queue order protects the publication copy; validation still gates commit.
        const [, acceptedFeedback, reaction, capillary] = await Promise.all([
          result.render.completion, feedback(result.simulation),
          reactionTicket ? life.trackMap(reactionTicket.read()) : Promise.resolve(null),
          capillaryTicket ? life.trackMap(capillaryTicket.read()) : Promise.resolve(null),
          result.boundaryCompletion,
        ]);
        const { position, orientation, clock: publishedClock, nodeCount } = acceptedFeedback;
        life.throwIfStopped();
        if (rigid) {
          const advance = packets.reduce((sum, packet) => sum + packet[3], 0);
          if (Math.abs(publishedClock - clock - advance) > Math.max(1e-7, Math.abs(clock) * 2 ** -40)) {
            throw Error('rigid glass GPU clock does not match submitted trajectory');
          }
        }
        if (rigid && (!reaction || !reaction.accepted)) throw Error('rigid glass contact reaction rejected');
        if (boundaryEnabled && (!capillary || !capillary.accepted)) throw Error('rigid glass capillary reaction rejected');
        const applied = boundaryEnabled
          ? (await import('../../engine/game/glass-reaction-merge.mjs')).mergeGlassReactions(reaction, capillary)
          : reaction;
        rigidPlan?.commit({ position, orientation });
        rigidPlan = null;
        if (rigid) status.dataset.rigidReaction = JSON.stringify(rigid.applyReaction(applied));
        if (rigid && intent.active) status.dataset.rigidGrab = JSON.stringify({ intent, position, orientation, clock: publishedClock });
        clock = publishedClock;
        publishedNodes = nodeCount;
        // Includes queue wait and feedback; this is not a GPU timestamp.
        if (generation === timingGeneration) {
          updateMs = performance.now() - started; sample(timings.update, updateMs);
        }
        if (!rigid) {
          scene.vessel.pose = { position, orientation }; scene.vessel.previousPose = structuredClone(scene.vessel.pose);
        }
      } catch (error) {
        try { rigidPlan?.cancel(); } catch (failure) { fatal = failure.message; }
        if (!life.isExpectedStop(error)) fatal = error.message;
      } finally {
        reactionTicket?.cancel(); capillaryTicket?.cancel(); pending = false;
        pumpSimulation();
      }
    }
    function pumpSimulation() {
      if (life.stopped || pending || paused || fatal || elapsed < scene.fixedStep) return;
      // Drain admitted wall time after accepted feedback, not only once per RAF.
      // simulate sets pending synchronously before its first await.
      const advance = Math.min(rigid ? scene.fixedStep : .025, elapsed);
      elapsed -= advance;
      life.trackPending(simulate(advance));
    }
    function frame(now) {
      if (life.stopped) return;
      const dt = Math.max(0, (now - last) / 1000); last = now;
      if (!paused && !fatal) {
        elapsed += dt;
        if (elapsed > .25) { dropped += elapsed - .25; elapsed = .25; }
      } else elapsed = 0;
      // Explicit prototype pixel budget until shared optical traversal is profiled
      // and optimized. This is not the game's final quality/performance policy.
      const scale = Math.min(window.devicePixelRatio || 1, Number(quality.value) / Math.max(canvas.clientWidth, canvas.clientHeight, 1));
      const width = Math.max(1, Math.round(canvas.clientWidth * scale)), height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (!renderPending && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width; canvas.height = height;
        timingGeneration++; Object.values(timings).forEach(series => { series.length = 0; });
        renderMs = updateMs = 0; frames = 0; fps = 0; fpsStart = now;
      }
      pumpSimulation();
      if (!renderPending && !fatal) {
        try {
          const started = performance.now();
          const draw = renderer.draw(context.getCurrentTexture().createView(), packGlassViewCamera(scene, canvas.width / canvas.height));
          renderPending = true;
          // One outstanding draw bounds GPU work; physics keeps its own scheduler.
          life.trackPending(draw.completion.then(async () => {
            if (life.stopped) return;
            frames++;
            renderMs = performance.now() - started;
            sample(timings.render, renderMs);
            const gpuMs = await draw.measurement;
            if (!life.stopped && Number.isFinite(gpuMs)) sample(timings.gpuView, gpuMs);
          }).catch(error => { if (!life.stopped) fatal = error.message; }).finally(() => { renderPending = false; }));
        } catch (error) { fatal = error.message; }
      }
      if (now - fpsStart > 1000) { fps = frames * 1000 / (now - fpsStart); frames = 0; fpsStart = now; }
      status.dataset.renderMetrics = JSON.stringify({ width: canvas.width, height: canvas.height, clock, dropped,
        render: summary(timings.render), update: summary(timings.update), gpuView: summary(timings.gpuView) });
      if (rigid && !fatal && !life.stopped) status.dataset.rigidMetrics = JSON.stringify(rigid.getSnapshot());
      status.dataset.rigidMode = rigid ? 'jolt-fluid-staggered-prototype' : 'authored-trajectory';
      show(fatal || `Стакан · прототип · ${canvas.width}×${canvas.height} · ${fps.toFixed(0)} GPU-completed renders/s · t=${clock.toFixed(2)} · backlog=${elapsed.toFixed(2)}s · dropped=${dropped.toFixed(2)}s\nПоле: ${publishedNodes} узлов · update + queue + feedback: ${updateMs.toFixed(1)} мс · draw + queue: ${renderMs.toFixed(1)} мс${renderer.profile ? ` · view GPU: ${timings.gpuView.at(-1)?.toFixed(1) ?? '…'} мс` : ''}\nСтрелки / ЛКМ: наклон · Shift+↑↓ / колесо: высота · ПКМ: сдвиг · Пробел: пауза · R: сброс\nШторм/океан — отдельная сцена. Оптика и проливание ещё проверяются.`);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  } catch (error) {
    if (typeof error?.retireResources === 'function') {
      life.own({ runtime: { dispose: error.retireResources } });
    }
    life.stop(error);
    if (!life.isExpectedStop(error)) {
      show(`Стакан не запущен: ${error.message}`);
      console.error(error);
    }
  } finally {
    life.markInitSettled();
  }
  if (life.stopped) await life.shutdown();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else void start();
}

export { resolveGlassLiquidHostMode, glassLiquidComputeFilenames,
  glassLiquidRuntimeOptions, applyGlassLiquidQueryTransition };
