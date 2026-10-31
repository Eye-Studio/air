import { createPlanetMeshResidency } from '../../engine/terrain/planet-mesh-residency.mjs';

const abortError = () => new DOMException('Planet mesh demand retired', 'AbortError');

/** Lazy, bounded browser adapter. Abort ignores a result but drains the actual
 * cook before settling; it does not pretend synchronous worker work stopped.
 * dispose() terminates it. No automatic retry, renderer or GPU ownership.
 */
export function createPlanetMeshWorkerPort({ createWorker = () => new Worker(
  new URL('./planet-mesh-worker.mjs', import.meta.url), { type: 'module', name: 'air-planet-mesh' }) } = {}) {
  if (typeof createWorker !== 'function') throw TypeError('Planet mesh worker factory');
  let worker = null, active = null, sequence = 0, disposed = false;
  function retireWorker() {
    const previous = worker; worker = null;
    previous?.terminate();
  }
  function settle(error, mesh) {
    const job = active; active = null;
    if (!job) return;
    if (job.signal?.aborted) job.reject(abortError());
    else if (error) job.reject(error);
    else if (!mesh || mesh.generation !== job.generation || !(mesh.positions instanceof Float32Array)
      || !(mesh.indices instanceof Uint32Array) || !(mesh.sourceCoordinates instanceof Float64Array)) {
      job.reject(Error('Planet mesh worker output/generation mismatch'));
    } else job.resolve(mesh);
  }
  function ensureWorker() {
    if (worker) return;
    const instance = createWorker(); worker = instance;
    instance.addEventListener('message', event => {
      if (worker !== instance || !active || event.data?.id !== active.id) return;
      if (typeof event.data.error === 'string') settle(Error(event.data.error));
      else settle(null, event.data.mesh);
    });
    for (const type of ['error', 'messageerror']) instance.addEventListener(type, event => {
      if (worker !== instance) return;
      retireWorker(); settle(Error('Planet mesh worker failed: ' + (event.message ?? type)));
    });
  }
  function cook(request, { signal } = {}) {
    if (disposed) return Promise.reject(Error('Planet mesh worker port disposed'));
    if (active) return Promise.reject(Error('Planet mesh worker port already cooking'));
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      try {
        const g = request?.grid;
        if (!g || !(g.samples instanceof Float32Array || g.samples instanceof Float64Array)
          || !Number.isInteger(g.width) || !Number.isInteger(g.height) || g.width < 3 || g.height < 3
          || g.width > 1025 || g.height > 1025 || g.samples.length !== g.width * g.height
          || typeof SharedArrayBuffer !== 'undefined' && g.samples.buffer instanceof SharedArrayBuffer) {
          throw TypeError('Planet mesh worker requires bounded owned source samples');
        }
        const samples = g.samples.slice();
        const payload = { radius: request.radius, generation: request.generation, positionErrorMeters: request.positionErrorMeters,
          maxLeaves: request.maxLeaves, maxDepth: request.maxDepth, rectangle: { ...request.rectangle },
          grid: { width: g.width, height: g.height, origin: [...g.origin], step: [...g.step],
            grid: g.grid, horizontalCrs: g.horizontalCrs, verticalCrs: g.verticalCrs, samples } };
        ensureWorker();
        if (sequence >= Number.MAX_SAFE_INTEGER) throw RangeError('Planet mesh worker job identity exhausted');
        const id = ++sequence; active = { id, generation: request.generation, signal, resolve, reject };
        worker.postMessage({ id, request: payload }, [samples.buffer]);
      } catch (error) {
        if (active) active = null;
        reject(error);
      }
    });
  }
  return Object.freeze({ cook, dispose() {
    if (disposed) return;
    disposed = true; retireWorker();
    const job = active; active = null; job?.reject(Error('Planet mesh worker port disposed'));
  } });
}

/** Browser lifetime facade: terminate transport BEFORE awaiting the shared
 * owner's drain, including a worker that never produces another message.
 */
export function createBrowserPlanetMeshResidency(options) {
  const port = createPlanetMeshWorkerPort(options);
  const owner = createPlanetMeshResidency({ cook: port.cook });
  return Object.freeze({ request: owner.request, retry: owner.retry, getReady: owner.getReady,
    getStatus: owner.getStatus, whenIdle: owner.whenIdle,
    dispose() { port.dispose(); return owner.dispose(); } });
}
