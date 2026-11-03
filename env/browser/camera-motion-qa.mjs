const STRAFE = Object.freeze({ KeyD: true });
const TURN = Object.freeze({ ArrowRight: true });
const COAST = Object.freeze({});
const TOTAL_TICKS = 48;

export function installCameraMotionQA({ location, document, signal } = {}) {
  if (!location || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return null;
  const params = new URLSearchParams(location.search);
  if (params.has('qa') || ![['cameraMotionQA', '1'], ['scene', 'earth'], ['framePerf', '1']]
    .every(([key, value]) => params.getAll(key).length === 1 && params.get(key) === value)) return null;
  if (signal?.aborted) return null;
  document ??= globalThis.document;
  if (!document?.body || typeof document.createElement !== 'function'
    || (signal && (typeof signal.addEventListener !== 'function'
      || typeof signal.removeEventListener !== 'function'))) return null;

  const panel = document.createElement('section');
  panel.id = 'cameraMotionQA';
  panel.style.cssText = 'position:fixed;right:12px;top:130px;z-index:9970;max-width:360px;max-height:220px;overflow:auto;padding:10px;background:#17222cee;color:#eee;font:12px monospace';
  const start = document.createElement('button');
  start.type = 'button';
  start.textContent = 'Run camera motion (48 input ticks)';
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = 'Stop';
  const status = document.createElement('pre');
  status.id = 'cameraMotionQAStatus';
  status.style.cssText = 'white-space:pre-wrap;margin:8px 0 0';
  panel.append(start, stop, status);

  let disposed = false;
  let state = 'idle';
  let inputTicks = 0;
  let simulatedSeconds = 0;
  let reason = null;
  function render() {
    status.textContent = JSON.stringify({ state, inputTicks, totalTicks: TOTAL_TICKS, simulatedSeconds, reason });
  }
  function cancel(why) {
    state = 'cancelled';
    reason = why;
    render();
  }
  function onStart() {
    if (disposed) return;
    state = 'running';
    inputTicks = 0;
    simulatedSeconds = 0;
    reason = null;
    render();
  }
  function onStop() {
    if (!disposed) cancel('stopped');
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancel(signal?.aborted ? 'aborted' : 'disposed');
    start.removeEventListener('click', onStart);
    stop.removeEventListener('click', onStop);
    signal?.removeEventListener('abort', dispose);
    panel.remove();
  }
  function sample({ dt, mode, keys }) {
    if (disposed || state !== 'running') return keys;
    if (keys && Object.values(keys).some(value => value === true)) {
      cancel('manual-input');
      return keys;
    }
    if (mode !== 'free') {
      cancel('mode-not-free');
      return keys;
    }
    if (!Number.isFinite(dt) || dt < 0 || dt > 0.05) {
      cancel('invalid-dt');
      return keys;
    }
    if (dt === 0) return keys;
    const syntheticKeys = inputTicks < 24 ? STRAFE : inputTicks < 30 ? TURN : COAST;
    inputTicks += 1;
    simulatedSeconds += dt;
    if (inputTicks === TOTAL_TICKS) state = 'complete';
    render();
    return syntheticKeys;
  }
  start.addEventListener('click', onStart);
  stop.addEventListener('click', onStop);
  signal?.addEventListener('abort', dispose, { once: true });
  render();
  document.body.append(panel);
  return Object.freeze({ sample, dispose });
}

if (typeof window !== 'undefined') {
  window.EngineCameraMotionQA = Object.freeze({ install: installCameraMotionQA });
}
