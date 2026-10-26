/**
 * Pure game-side rocket flight session: wall-clock scheduling over an injected
 * runtime. No DOM/GPU. Owns the runtime after successful creation.
 */

function requireRuntime(runtime) {
  if (runtime == null || typeof runtime !== 'object') {
    throw TypeError('Rocket flight session requires a runtime');
  }
  for (const name of ['advance', 'snapshot', 'dispose']) {
    if (typeof runtime[name] !== 'function') {
      throw TypeError(`Rocket flight runtime requires ${name}()`);
    }
  }
  return runtime;
}

function requireFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw TypeError(`${name} must be a finite number`);
  }
  return value;
}

function requireBoolean(value, name) {
  if (typeof value !== 'boolean') {
    throw TypeError(`${name} must be a boolean`);
  }
  return value;
}

function clampControlRange(value, name, lo, hi) {
  const n = requireFinite(value, name);
  if (n < lo || n > hi) {
    throw RangeError(`${name} must be in [${lo}, ${hi}]`);
  }
  return n;
}

function readControls(input) {
  if (input == null || typeof input !== 'object') {
    throw TypeError('controls must be an object');
  }
  // Validate all channels before mutating session state.
  const pitch = clampControlRange(input.pitch, 'pitch', -1, 1);
  const yaw = clampControlRange(input.yaw, 'yaw', -1, 1);
  const throttle = clampControlRange(input.throttle, 'throttle', 0, 1);
  return {pitch, yaw, throttle};
}

function cloneControls(controls) {
  return {pitch: controls.pitch, yaw: controls.yaw, throttle: controls.throttle};
}

function clearControls() {
  return {pitch: 0, yaw: 0, throttle: 0};
}

/**
 * @param {{runtime: {advance: Function, snapshot: Function, dispose: Function}, onAdvance?: ((info: {dt: number, frame: object}) => void)|null}} options
 */
export function createRocketFlightSession({runtime, onAdvance = null} = {}) {
  const owned = requireRuntime(runtime);
  if (onAdvance != null && typeof onAdvance !== 'function') {
    throw TypeError('onAdvance must be a function or null');
  }

  let accepted;
  try {
    accepted = owned.snapshot();
  } catch (error) {
    // Creation failed before ownership transfer; caller still owns runtime.
    throw error;
  }

  let running = false;
  let pausedReason = null;
  let controls = clearControls();
  let lastMs = null;
  let observedMs = null;
  let disposed = false;
  let fault = null;
  let notify = onAdvance;

  function alive() {
    if (disposed) throw Error('Rocket flight session disposed');
    if (fault) throw Error(`Rocket flight session faulted: ${fault.message}`);
  }

  function publish() {
    return {
      running,
      pausedReason,
      controls: cloneControls(controls),
      frame: structuredClone(accepted),
    };
  }

  function poison(error) {
    fault = error instanceof Error ? error : Error(String(error));
    running = false;
    lastMs = null;
  }

  function notifyAdvance(previousTime, frame) {
    const dt = frame.timeSeconds - previousTime;
    if (!(dt > 0) || !notify) return;
    try {
      notify({dt, frame: structuredClone(frame)});
    } catch (error) {
      poison(error);
      throw error;
    }
  }

  function step(seconds) {
    const previousTime = accepted.timeSeconds;
    let frame;
    try {
      frame = owned.advance(seconds, cloneControls(controls));
    } catch (error) {
      poison(error);
      throw error;
    }
    accepted = frame;
    notifyAdvance(previousTime, frame);
    return frame;
  }
  function deactivate(){
    alive();running=false;controls=clearControls();pausedReason='inactive';lastMs=null;
  }

  return {
    setControls(input) {
      alive();
      controls = readControls(input);
    },

    setRunning(value) {
      alive();
      running = requireBoolean(value, 'running');
      lastMs = null;
      if (running) pausedReason = null;
    },

    cutoff() {
      alive();
      controls = {pitch: controls.pitch, yaw: controls.yaw, throttle: 0};
      step(0); // Publish engine cutoff immediately without advancing physical time.
    },
    refillPropellant(){
      alive();if(typeof owned.refillPropellant!=='function')throw Error('Rocket runtime lacks refilling');
      accepted=owned.refillPropellant();return publish();
    },
    deactivate,

    tick(nowMs, {active = true} = {}) {
      alive();
      const now = requireFinite(nowMs, 'nowMs');
      requireBoolean(active,'active');
      if (observedMs !== null && now < observedMs) {
        throw RangeError('Rocket flight clock moved backwards');
      }
      observedMs=now;
      if (active !== true) {
        deactivate();
        return publish();
      }
      const dt = lastMs === null ? 0 : (now - lastMs) / 1000;
      lastMs = now;
      if (running && dt > 0.25) {
        running = false;
        lastMs = null;
        pausedReason = 'stalled';
        return publish();
      }
      if (running) step(dt);
      return publish();
    },

    manualStep(seconds) {
      alive();
      const total = requireFinite(seconds, 'seconds');
      if (total < 0 || total > 1) {
        throw RangeError('manualStep requires 0..1 seconds');
      }
      running = false;
      pausedReason = 'manual';
      lastMs = null;
      const chunks = [];
      let sum = 0;
      while (chunks.length < 4 && sum < total) {
        chunks.push(Math.min(0.25, total - sum));
        sum = chunks.reduce((acc, value) => acc + value, 0);
      }
      if (chunks.length) chunks[chunks.length - 1] += total - sum;
      for (const chunk of chunks) step(chunk);
      return publish();
    },

    snapshot() {
      alive();
      return publish();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      notify = null;
      running = false;
      lastMs = null;
      try {
        owned.dispose();
      } catch (error) {
        poison(error);
        throw error;
      }
    },
  };
}
