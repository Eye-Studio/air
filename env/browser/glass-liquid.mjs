import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { packGlassViewCamera } from '../../engine/game/glass-view-camera.mjs';
import { createGlassLiquidRuntime } from '../../rhi/glass-liquid-runtime.mjs';
import { createGlassLiquidView } from '../../rhi/glass-liquid-view.mjs';
import { mapVesselControls } from '../../engine/water/vessel-controls.mjs';
import { prepareGlassControlFrame } from '../../engine/game/glass-control-frame.mjs';
import { GLASS_FEEDBACK_BYTES, GLASS_FEEDBACK_OFFSETS, decodeGlassGpuFeedback } from '../../engine/game/glass-gpu-feedback.mjs';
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
  // Teardown must observe partial GPU/fetch init; register before the first await.
  life.attachPageLifecycle(window);
  show('Стакан: загрузка общих GPU-шейдеров…');
  try {
    if (!isSecureContext || !navigator.gpu) throw new Error('Для WebGPU требуется доверенный HTTPS и поддерживающий его браузер');
    life.throwIfStopped();
    const adapter = await navigator.gpu.requestAdapter();
    life.throwIfStopped();
    if (!adapter) throw new Error('WebGPU adapter unavailable');
    const device = await adapter.requestDevice();
    life.own({ device });
    life.throwIfStopped();
    let fatal = null, paused = false;
    device.addEventListener('uncapturederror', event => { fatal = event.error.message; });
    device.lost.then(info => { fatal = `GPU lost: ${info.message}`; });
    const filenames = { contact: 'liquid-glass-contact', motion: 'liquid-motion', density: 'liquid-density', frame: 'liquid-frame', root: 'liquid-root', surface: 'liquid-surface' };
    const sources = {};
    for (const [name, file] of Object.entries(filenames)) {
      const response = await fetch(`/shaders/compute/${file}.wgsl`, { signal: life.signal });
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      sources[name] = await response.text();
      life.throwIfStopped();
    }
    const scene = createGlassLiquidScene();
    const runtime = await createGlassLiquidRuntime(device, scene, sources, { ...scene.surfaceRuntime, signal: life.signal });
    life.own({ runtime });
    life.throwIfStopped();
    await runtime.initialized;
    life.throwIfStopped();
    const readback = device.createBuffer({ size: GLASS_FEEDBACK_BYTES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    life.own({ readback });
    async function feedback(simulation = null) {
      if (life.stopped) throw Object.assign(new Error('glass host stopped'), { name: 'AbortError' });
      const encoder = device.createCommandEncoder({ label: 'glass coherent feedback' });
      encoder.copyBufferToBuffer(runtime.renderData.field, 0, readback, GLASS_FEEDBACK_OFFSETS.header, 32);
      encoder.copyBufferToBuffer(runtime.renderData.field, 64, readback, GLASS_FEEDBACK_OFFSETS.pose, 48);
      if (simulation) encoder.copyBufferToBuffer(simulation.status, 0, readback, GLASS_FEEDBACK_OFFSETS.root, 4);
      encoder.copyBufferToBuffer(runtime.renderData.status, 0, readback, GLASS_FEEDBACK_OFFSETS.surface, 16);
      device.queue.submit([encoder.finish()]);
      const mapped = readback.mapAsync(GPUMapMode.READ);
      life.trackMap(mapped);
      await mapped;
      try { return decodeGlassGpuFeedback(readback.getMappedRange(), runtime.renderData.feedbackOptions); }
      finally { readback.unmap(); }
    }
    // A fence confirms execution, not successful publication. Validate before drawing.
    let publishedNodes = (await life.trackPending(feedback())).nodeCount;
    life.throwIfStopped();
    const canvas = document.getElementById('glcanvas'), context = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    life.own({ context });
    const renderer = await createGlassLiquidView(device, runtime.renderData.field, window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({ floorY: scene.floorY }), format);
    life.own({ renderer });
    life.throwIfStopped();
    const quality = document.createElement('select');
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
    let pending = false, last = performance.now(), frames = 0, fpsStart = last, fps = 0, clock = 0;
    let elapsed = 0, dropped = 0, updateMs = 0;
    async function simulate(dt) {
      pending = true;
      const started = performance.now();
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
        updateMs = performance.now() - started;
        scene.vessel.pose = { position, orientation }; scene.vessel.previousPose = structuredClone(scene.vessel.pose);
      } catch (error) {
        if (!life.isExpectedStop(error)) fatal = error.message;
      } finally { pending = false; }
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
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      if (!pending && !paused && !fatal && elapsed >= scene.fixedStep) {
        const advance = Math.min(.025, elapsed);
        elapsed -= advance;
        life.trackPending(simulate(advance));
      }
      try { renderer.draw(context.getCurrentTexture().createView(), packGlassViewCamera(scene, width / height)); } catch (error) { fatal = error.message; }
      frames++; if (now - fpsStart > 1000) { fps = frames * 1000 / (now - fpsStart); frames = 0; fpsStart = now; }
      show(fatal || `Стакан · прототип · ${width}×${height} · ${fps.toFixed(0)} submit FPS · t=${clock.toFixed(2)} · backlog=${elapsed.toFixed(2)}s · dropped=${dropped.toFixed(2)}s\nПоле: ${publishedNodes} узлов · обновление + очередь + feedback: ${updateMs.toFixed(1)} мс\nСтрелки / ЛКМ: наклон · Shift+↑↓ / колесо: высота · ПКМ: сдвиг · Пробел: пауза · R: сброс\nШторм/океан — отдельная сцена. Оптика и проливание ещё проверяются.`);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  } catch (error) {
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
