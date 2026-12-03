const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
function parameter(params, name, minimum, maximum) {
  const values = params.getAll(name);
  if (values.length !== 1 || !values[0].trim()) throw RangeError('Geographic camera QA requires ' + name);
  const value = Number(values[0]);
  if (!Number.isFinite(value) || value < minimum || value > maximum) throw RangeError('Invalid geographic camera QA ' + name);
  return value;
}
function synchronous(value, name) {
  if (value && typeof value.then === 'function') {
    // Reject asynchronous ownership without leaving rejected callback promises
    // unobserved. Never await compiler/controller work in this UI.
    Promise.resolve(value).catch(() => {});
    throw TypeError(name + ' must be synchronous');
  }
  return value;
}
const message = error => String(error?.message ?? error);

/** Explicit camera-controller QA only. No actor, renderer, input or shader
 * access. The host owns applying these poses and ordinary history invalidation.
 */
export function installGeographicCameraQA({ location, document, signal, apply, getStats, aerialBenchmark, resolutionBenchmark,
  setIntervalFn = globalThis.setInterval, clearIntervalFn = globalThis.clearInterval } = {}) {
  const params = new URLSearchParams(location?.search ?? '');
  const exact = (name, value) => params.getAll(name).length === 1 && params.get(name) === value;
  const cameraRequested = exact('reliefSourceCohorts', '1') && exact('cohortCameraQA', '1')
    || exact('transmissionCameraQA', '1');
  const earth = exact('scene', 'earth') && cameraRequested;
  const orbit = exact('scene', 'orbit') && exact('framePerf', '1') && exact('orbitDescentQA', '1');
  const rocket = exact('scene', 'rocket') && exact('framePerf', '1') && exact('rocketAerialFieldQA', '1');
  if (!LOOPBACK.includes(location?.hostname) || !(earth || orbit || rocket) || params.has('qa')) return null;
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
      || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw TypeError('Geographic camera QA AbortSignal required');
  }
  if (signal?.aborted) return null;
  const lat = rocket ? null : parameter(params, 'geoLat', -90, 90);
  const height = rocket ? null : parameter(params, 'geoHeight', 1, 1e7);
  const longitude = rocket ? null : (params.has('geoLon') ? parameter(params, 'geoLon', -180, 180) : 0.05);
  if (typeof apply !== 'function' || typeof getStats !== 'function' || typeof setIntervalFn !== 'function'
      || typeof clearIntervalFn !== 'function' || typeof document?.createElement !== 'function'
      || typeof document?.body?.append !== 'function') throw TypeError('Geographic camera QA dependencies required');
  let closed = false, timer, timerRegistered = false, lastWaypoint = null, applyError = null;
  const panel = document.createElement('aside'); panel.id = 'geographicCameraQA';
  panel.style.cssText = 'position:fixed;left:12px;top:270px;z-index:9950;max-width:430px;padding:8px;background:#111e;color:#ddd;font:11px monospace';
  const status = document.createElement('pre'); status.id = 'geographicCameraQAStatus';
  status.style.cssText = 'max-height:140px;overflow:auto;white-space:pre-wrap;margin:6px 0 0';
  function refresh() {
    if (closed) return;
    let stats = null, error = applyError;
    try { stats = synchronous(getStats(), 'getStats') ?? null; }
    catch (failure) { error = message(failure); }
    if (closed) return;
    try { status.textContent = JSON.stringify({ lastWaypoint, stats, error }, null, 2); }
    catch (failure) {
      status.textContent = JSON.stringify({ lastWaypoint, stats: null, error: message(failure) }, null, 2);
    }
  }
  const bindings = [];
  if (!rocket) {
    for (const [name, lon, text] of [['east', 0.075, 'Camera east (.075)'], ['actor', 0.05, 'Camera actor (.05)']]) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = text;
      const click = () => {
        if (closed) return;
        const waypoint = Object.freeze({ name, lat, lon, height });
        lastWaypoint = waypoint; applyError = null;
        try { synchronous(apply(waypoint), 'apply'); }
        catch (failure) { applyError = message(failure); }
        refresh();
      };
      button.addEventListener('click', click); bindings.push({ button, click }); panel.append(button);
    }
    const fields = {};
    for (const [key, text, initial, min, max] of [
      ['lat', 'Camera latitude', lat, -90, 90],
      ['lon', 'Camera longitude', longitude, -180, 180],
      ['height', 'Camera height metres', height, 1, 1e7],
    ]) {
      const label = document.createElement('label'), input = document.createElement('input');
      label.textContent = text; label.style.display = 'block';
      input.type = 'number'; input.id = 'geographicCameraQA-' + key;
      input.min = String(min); input.max = String(max); input.step = 'any'; input.value = String(initial);
      label.htmlFor = input.id; fields[key] = input;
      panel.append(label, input);
    }
    const custom = document.createElement('button'); custom.type = 'button'; custom.textContent = 'Apply camera coordinates';
    const customClick = () => {
      if (closed) return;
      applyError = null;
      try {
        const values = new URLSearchParams({ geoLat: fields.lat.value, geoLon: fields.lon.value, geoHeight: fields.height.value });
        const waypoint = Object.freeze({ name: 'custom', lat: parameter(values, 'geoLat', -90, 90),
          lon: parameter(values, 'geoLon', -180, 180), height: parameter(values, 'geoHeight', 1, 1e7) });
        lastWaypoint = waypoint; synchronous(apply(waypoint), 'apply');
      } catch (failure) { applyError = message(failure); }
      refresh();
    };
    custom.addEventListener('click', customClick); bindings.push({ button: custom, click: customClick }); panel.append(custom);
  }
  const benchmarks = [];
  if (orbit && exact('aerialAuto', '1') && aerialBenchmark) {
    benchmarks.push(
      ['Use canonical atmosphere', () => aerialBenchmark.select(false)],
      ['Use RGB aerial field', () => aerialBenchmark.select(true)],
      ['Reset frame timings', () => aerialBenchmark.reset()],
    );
  }
  if (rocket && aerialBenchmark) {
    const selectThenReset = enabled => {
      synchronous(aerialBenchmark.select(enabled), 'aerialBenchmark.select');
      synchronous(aerialBenchmark.reset(), 'aerialBenchmark.reset');
    };
    benchmarks.push(
      ['Use canonical atmosphere', () => selectThenReset(false)],
      ['Use RGB aerial field', () => selectThenReset(true)],
    );
  }
  if (orbit && exact('offscreenDisplayQA', '1') && resolutionBenchmark) {
    benchmarks.push(
      ['Use render scale 2', () => resolutionBenchmark.select(2)],
      ['Use render scale 4', () => resolutionBenchmark.select(4)],
    );
  }
  for (const [label, action] of benchmarks) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    const click = () => {
      if (closed) return;
      applyError = null;
      try { synchronous(action(), label); } catch (failure) { applyError = message(failure); }
      refresh();
    };
    button.addEventListener('click', click); bindings.push({ button, click }); panel.append(button);
  }
  panel.append(status);
  function dispose() {
    if (closed) return;
    closed = true;
    for (const { button, click } of bindings) button.removeEventListener('click', click);
    signal?.removeEventListener('abort', dispose);
    panel.remove();
    if (timerRegistered) { timerRegistered = false; clearIntervalFn(timer); }
  }
  const controller = Object.freeze({ dispose });
  signal?.addEventListener('abort', dispose, { once: true });
  if (signal?.aborted) { dispose(); return null; }
  document.body.append(panel); refresh();
  if (!closed) {
    try {
      timer = setIntervalFn(refresh, 500);
      if (closed) clearIntervalFn(timer); else timerRegistered = true;
    } catch (failure) { applyError = message(failure); refresh(); }
  }
  return controller;
}

if (typeof window !== 'undefined') window.EngineGeographicCameraQA = Object.freeze({ install: installGeographicCameraQA });
