import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { packGlassViewCamera } from '../../engine/game/glass-view-camera.mjs';
import { createGlassLiquidRuntime } from '../../rhi/glass-liquid-runtime.mjs';
import { createGlassLiquidView } from '../../rhi/glass-liquid-view.mjs';
import { mapVesselControls } from '../../engine/water/vessel-controls.mjs';
import { prepareGlassControlFrame } from '../../engine/game/glass-control-frame.mjs';
import { GLASS_FEEDBACK_BYTES, GLASS_FEEDBACK_OFFSETS, decodeGlassGpuFeedback } from '../../engine/game/glass-gpu-feedback.mjs';
import { SPARSE_GLASS_FEEDBACK_BYTES, SPARSE_GLASS_FEEDBACK_OFFSETS, decodeSparseGlassGpuFeedback } from '../../engine/game/glass-sparse-feedback.mjs';
import { createMassCapSideWGSL } from '../../engine/water/mass-cap-side-source.mjs';
import { createComponentCapViewSource } from '../../engine/water/component-cap-view-source.mjs';
import {
  beginGlassPointerActivity,
  clearGlassPointerActivity,
  createGlassHostLifetime,
  releaseGlassPointerButton,
} from './glass-liquid-lifetime.mjs';

async function start() {
  if (sessionStorage.getItem('glActiveScene') !== 'glass-liquid') return;
  const status = document.createElement('div'); status.id = 'glassLiquidStatus';
  Object.assign(status.style, { position: 'fixed', left: '12px', top: '12px', color: 'white', background: '#161b22e8', padding: '12px', maxWidth: '580px', font: '14px monospace', zIndex: 30 });
  document.body.append(status);
  const show = text => { status.textContent = text; };
  const life = createGlassHostLifetime();
  let quality = null;
  const listen = (target, type, listener, options = {}) => target.addEventListener(type, listener, { ...options, signal: life.signal });
  // Teardown must observe partial GPU/fetch init; register before the first await.
  life.attachPageLifecycle(window);
  life.attachMenuLifecycle(window, window.EngineSceneMenu, () => { status.remove(); quality?.remove(); });
  show('Стакан: загрузка общих GPU-шейдеров…');
  try {
    if (!isSecureContext || !navigator.gpu) throw new Error('Для WebGPU требуется доверенный HTTPS и поддерживающий его браузер');
    life.throwIfStopped();
    const adapter = await navigator.gpu.requestAdapter();
    life.throwIfStopped();
    if (!adapter) throw new Error('WebGPU adapter unavailable');
    const profileGpu = new URLSearchParams(window.location.search).get('glassProfile') === '1';
    const requiredFeatures = profileGpu && adapter.features?.has('timestamp-query') ? ['timestamp-query'] : [];
    const device = await adapter.requestDevice({ requiredFeatures });
    life.own({ device });
    life.throwIfStopped();
    let fatal = null, paused = false;
    device.addEventListener('uncapturederror', event => { fatal = event.error.message; });
    device.lost.then(info => { fatal = `GPU lost: ${info.message}`; });
    const search = new URLSearchParams(window.location.search);
    const filenames = { contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density', frame: 'liquid-frame', root: 'liquid-root', surface: 'liquid-surface' };
    const sparseEnabled = search.get('glassSurface') === 'sparse';
    // Entry: ?glassSurface=sparse&glassFloorFilm=1 — deposit/field → optic bind.
    // Scene hands off gameplay settle retention (contact+velocity); no fixture all-retain.
    const floorFilmScene = search.get('glassFloorFilm') === '1';
    if (floorFilmScene && !sparseEnabled) {
      throw new Error('glassFloorFilm=1 requires glassSurface=sparse');
    }
    if (sparseEnabled) {
      Object.assign(filenames, {
        sparseSupport: 'liquid-sparse-support',
        sparseGeometric: 'liquid-sparse-geometric',
        geometricField: 'liquid-geometric-field',
      });
    }
    if (floorFilmScene) {
      Object.assign(filenames, {
        isolation: 'liquid-isolated-components',
        joint: 'liquid-joint-publication',
        tags: 'liquid-component-tags',
        caps: 'liquid-component-caps',
        deposit: 'liquid-floor-film-deposit',
        depositField: 'liquid-floor-film-deposit-field',
      });
    }
    const capillaryEnabled = search.get('glassCapillary') === '1';
    if (capillaryEnabled) Object.assign(filenames, { energy: 'liquid-surface-energy', kick: 'liquid-capillary-kick' });
    const sources = {};
    for (const [name, file] of Object.entries(filenames)) {
      const response = await fetch(`/shaders/compute/${file}.wgsl`, { signal: life.signal });
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      sources[name] = await response.text();
      life.throwIfStopped();
    }
    if (floorFilmScene) {
      // Mass-cap core precedes component-caps assembly (same as sparse analytic runtime).
      const massCap = await fetch('/shaders/compute/liquid-mass-cap.wgsl', { signal: life.signal });
      if (!massCap.ok) throw new Error(`liquid-mass-cap: HTTP ${massCap.status}`);
      sources.caps = `${await massCap.text()}\n${sources.caps}`;
      life.throwIfStopped();
    }
    const scene = createGlassLiquidScene({ surfaceTension: capillaryEnabled });
    const runtime = await createGlassLiquidRuntime(device, scene, sources, { ...scene.surfaceRuntime,
      ...(sparseEnabled ? {
        surfaceModel: 'sparse-geometric',
        sparsePrototype: true,
        fitSurfaceDomain: false,
        growDomain: false,
      } : {}),
      ...(floorFilmScene ? {
        floorFilmScene: true,
        isolatedComponents: true,
        excludeIsolatedComponents: true,
        analyticCaps: true,
      } : {}),
      signal: life.signal });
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
    life.throwIfStopped();
    const canvas = document.getElementById('glcanvas'), context = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    life.own({ context });
    const ray = window.EngineShaderChunks.webgpuRay;
    let viewSource;
    let viewOptions = {
      profileGpu,
      surfaceModel: runtime.renderData.surfaceModel,
      ...(sparseEnabled ? { status: runtime.renderData.status } : {}),
    };
    if (floorFilmScene) {
      const [massCap, capRay, filmRay] = await Promise.all([
        fetch('/shaders/compute/liquid-mass-cap.wgsl', { signal: life.signal }).then((r) => {
          if (!r.ok) throw new Error(`liquid-mass-cap: HTTP ${r.status}`);
          return r.text();
        }),
        fetch('/shaders/compute/liquid-mass-cap-ray.wgsl', { signal: life.signal }).then((r) => {
          if (!r.ok) throw new Error(`liquid-mass-cap-ray: HTTP ${r.status}`);
          return r.text();
        }),
        fetch('/shaders/compute/liquid-floor-film-ray.wgsl', { signal: life.signal }).then((r) => {
          if (!r.ok) throw new Error(`liquid-floor-film-ray: HTTP ${r.status}`);
          return r.text();
        }),
      ]);
      life.throwIfStopped();
      const capReaderSource = `${massCap}\n${capRay}\n${createMassCapSideWGSL()}\n${createComponentCapViewSource()}`;
      viewSource = ray.createGlassLiquidViewWGSL({
        floorY: scene.floorY,
        surfaceModel: 'sparse-geometric',
        analyticCaps: true,
        capReaderSource,
        floorFilmOptics: true,
        floorFilmSceneAdmission: true,
        floorFilmReaderSource: filmRay,
      });
      viewOptions = {
        ...viewOptions,
        analyticCaps: true,
        components: runtime.renderData.components,
        status: runtime.renderData.status,
        sceneFloorFilmPacket: runtime.renderData.floorFilmPacket,
        sceneFloorFilmFieldStatus: runtime.renderData.floorFilmFieldStatus,
      };
    } else {
      viewSource = ray.createGlassLiquidViewWGSL({
        floorY: scene.floorY,
        surfaceModel: runtime.renderData.surfaceModel,
      });
    }
    const renderer = await createGlassLiquidView(device, runtime.renderData.field, viewSource, format, viewOptions);
    life.own({ renderer });
    life.throwIfStopped();
    quality = document.createElement('select');
    for (const size of [256, 512, 1024]) { const option = document.createElement('option'); option.value = String(size); option.textContent = `GPU-прототип: максимум ${size}px`; quality.append(option); }
    Object.assign(quality.style, { position: 'fixed', top: '150px', left: '12px', zIndex: 30 });
    document.body.append(quality);
    const keys = {};
    const pointers = {
      pointerId: null,
      primary: { dx: 0, dy: 0, dragging: false },
      alternate: { dx: 0, dy: 0, dragging: false },
      wheel: 0,
    };
    listen(document, 'keydown', e => { if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); keys[e.code] = true; if (e.code === 'Space' && !e.repeat) paused = !paused; if (e.code === 'KeyR') location.reload(); });
    listen(document, 'keyup', e => { keys[e.code] = false; });
    listen(window, 'blur', () => { for (const k of Object.keys(keys)) keys[k] = false; clearGlassPointerActivity(pointers); });
    listen(canvas, 'contextmenu', e => e.preventDefault());
    listen(canvas, 'pointerdown', e => {
      if (beginGlassPointerActivity(pointers, e.button, e.pointerId)) canvas.setPointerCapture(e.pointerId);
    });
    listen(canvas, 'pointerup', e => { releaseGlassPointerButton(pointers, e.button, e.pointerId); });
    for (const event of ['pointercancel', 'lostpointercapture']) listen(canvas, event, e => {
      if (e.pointerId === pointers.pointerId) clearGlassPointerActivity(pointers);
    });
    listen(canvas, 'pointermove', e => {
      if (e.pointerId !== pointers.pointerId) return;
      // Mouse chord releases do not always emit pointerup until the last button.
      if (!(e.buttons & 1)) releaseGlassPointerButton(pointers, 0, e.pointerId);
      if (!(e.buttons & 2)) releaseGlassPointerButton(pointers, 2, e.pointerId);
      if (pointers.primary.dragging) { pointers.primary.dx += e.movementX; pointers.primary.dy += e.movementY; }
      if (pointers.alternate.dragging) { pointers.alternate.dx += e.movementX; pointers.alternate.dy += e.movementY; }
    });
    listen(canvas, 'wheel', e => {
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
      try {
        if (life.stopped) return;
        const intent = mapVesselControls({
          active: true, dt,
          keys: { ...keys, Shift: keys.ShiftLeft || keys.ShiftRight },
          primaryPointer: { ...pointers.primary },
          alternatePointer: { ...pointers.alternate },
          wheel: { dy: pointers.wheel },
          orientation: scene.vessel.pose.orientation,
        });
        pointers.primary.dx = pointers.primary.dy = pointers.alternate.dx = pointers.alternate.dy = pointers.wheel = 0;
        const packets = prepareGlassControlFrame(scene, intent, dt);
        const result = runtime.submitFrame(packets);
        await result.render.completion;
        const { position, orientation, clock: publishedClock, nodeCount } = await feedback(result.simulation);
        clock = publishedClock;
        publishedNodes = nodeCount;
        // Includes queue wait and feedback; this is not a GPU timestamp.
        if (generation === timingGeneration) {
          updateMs = performance.now() - started; sample(timings.update, updateMs);
        }
        scene.vessel.pose = { position, orientation }; scene.vessel.previousPose = structuredClone(scene.vessel.pose);
      } catch (error) {
        if (!life.isExpectedStop(error)) fatal = error.message;
      } finally { pending = false; }
    }
    function frame(now) {
      if (life.stopped) return;
      // Fatal host: publish the final status once, then stop RAF. Keep input,
      // quality settings, and menu/page lifetime so R reset and teardown still work.
      if (fatal) {
        show(fatal);
        return;
      }
      const dt = Math.max(0, (now - last) / 1000); last = now;
      if (!paused) {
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
      if (!pending && !paused && !fatal && elapsed >= scene.fixedStep) {
        const advance = Math.min(.025, elapsed);
        elapsed -= advance;
        life.trackPending(simulate(advance));
      }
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
      show(fatal || `Стакан · прототип · ${canvas.width}×${canvas.height} · ${fps.toFixed(0)} GPU-completed renders/s · t=${clock.toFixed(2)} · backlog=${elapsed.toFixed(2)}s · dropped=${dropped.toFixed(2)}s\nПоле: ${publishedNodes} узлов · update + queue + feedback: ${updateMs.toFixed(1)} мс · draw + queue: ${renderMs.toFixed(1)} мс${renderer.profile ? ` · view GPU: ${timings.gpuView.at(-1)?.toFixed(1) ?? '…'} мс` : ''}\nСтрелки / ЛКМ: наклон · Shift+↑↓ / колесо: высота · ПКМ: сдвиг · Пробел: пауза · R: сброс\nШторм/океан — отдельная сцена. Оптика и проливание ещё проверяются.`);
      if (!fatal) requestAnimationFrame(frame);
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

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else void start();
