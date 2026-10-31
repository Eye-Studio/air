const typed = Object.getPrototypeOf(Float32Array.prototype);
const bufferOf = Object.getOwnPropertyDescriptor(typed, 'buffer').get;
const offsetOf = Object.getOwnPropertyDescriptor(typed, 'byteOffset').get;
const lengthOf = Object.getOwnPropertyDescriptor(typed, 'length').get;
const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
function data(object, key, fallback) {
  if (!object || typeof object !== 'object') throw TypeError('Mesh demand record required');
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor && fallback !== undefined) return fallback;
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw TypeError('Mesh demand data property: ' + key);
  return descriptor.value;
}
const finite = n => typeof n === 'number' && Number.isFinite(n);
function pair(value) {
  if (!Array.isArray(value) || value.length !== 2) throw TypeError('Mesh grid coordinate pair');
  const out = [data(value, '0'), data(value, '1')];
  if (!out.every(finite)) throw TypeError('Finite mesh grid coordinates');
  return Object.freeze(out);
}
function copySamples(samples) {
  const prototype = Object.getPrototypeOf(samples ?? {});
  const Constructor = prototype === Float32Array.prototype ? Float32Array
    : prototype === Float64Array.prototype ? Float64Array : null;
  if (!Constructor) throw TypeError('Plain F32/F64 mesh samples required');
  const buffer = bufferOf.call(samples), length = lengthOf.call(samples);
  // The intrinsic brand check also rejects cross-realm SharedArrayBuffers.
  try { arrayBufferLength.call(buffer); } catch { throw TypeError('Shared mesh samples forbidden'); }
  if (length < 9 || length > 1025 ** 2) throw RangeError('Mesh sample budget');
  const owned = new Constructor(length);
  new Uint8Array(owned.buffer).set(new Uint8Array(buffer, offsetOf.call(samples), owned.byteLength));
  return owned;
}
function snapshot(input) {
  const source = data(input, 'grid'), width = data(source, 'width'), height = data(source, 'height');
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)) throw RangeError('Mesh grid dimensions');
  const horizontalCrs = data(source, 'horizontalCrs'), verticalCrs = data(source, 'verticalCrs'), grid = data(source, 'grid');
  if (horizontalCrs !== 4326 || verticalCrs !== 3855 || grid !== 'PixelIsPoint') throw TypeError('Mesh source schema');
  const origin = pair(data(source, 'origin')), step = pair(data(source, 'step'));
  if (!(step[0] > 0 && step[1] < 0) || step[0] * (width - 1) > 5 || -step[1] * (height - 1) > 5
    || Math.abs(origin[0]) > 360 || Math.abs(origin[0] + step[0] * (width - 1)) > 360
    || origin[1] > 85 || origin[1] + step[1] * (height - 1) < -85) throw RangeError('Mesh source domain');
  const r = data(input, 'rectangle'), rectangle = Object.freeze(Object.fromEntries(
    ['x0', 'y0', 'x1', 'y1'].map(key => [key, data(r, key)])));
  const { x0, y0, x1, y1 } = rectangle;
  if (![x0, y0, x1, y1].every(Number.isInteger) || !(x0 >= 0 && y0 >= 0 && x1 > x0 && y1 > y0 && x1 < width && y1 < height)) {
    throw RangeError('Mesh aligned rectangle');
  }
  const radius = data(input, 'radius'), positionErrorMeters = data(input, 'positionErrorMeters'), generation = data(input, 'generation');
  const maxLeaves = data(input, 'maxLeaves', 8192), maxDepth = data(input, 'maxDepth', 24);
  if (!finite(radius) || radius <= 0 || !finite(positionErrorMeters) || positionErrorMeters <= 0) throw RangeError('Mesh radius/error');
  if (!Number.isInteger(maxLeaves) || maxLeaves < 1 || maxLeaves > 32768 || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 24) {
    throw RangeError('Mesh cook work budget');
  }
  if (typeof generation !== 'string' || !generation.trim() || generation.length > 1024 || /[\x00-\x1f]/.test(generation)) throw TypeError('Mesh generation');
  const samples = copySamples(data(source, 'samples'));
  if (samples.length !== width * height) throw RangeError('Mesh sample shape');
  for (const value of samples) if (!finite(value) || !finite(radius + value) || radius + value <= 0) throw RangeError('Mesh radial samples');
  const metadata = { grid: { horizontalCrs, verticalCrs, grid, width, height, origin, step }, rectangle,
    radius, generation, positionErrorMeters, maxLeaves, maxDepth };
  const identity = JSON.stringify(metadata);
  return { identity, request: Object.freeze({ ...metadata, grid: Object.freeze({ ...metadata.grid, samples }) }) };
}
function same(a, b) {
  if (!a || !b || a.identity !== b.identity) return false;
  const x = a.request.grid.samples, y = b.request.grid.samples;
  if (Object.getPrototypeOf(x) !== Object.getPrototypeOf(y) || x.byteLength !== y.byteLength) return false;
  const xb = new Uint8Array(x.buffer), yb = new Uint8Array(y.buffer);
  return xb.every((value, i) => value === yb[i]);
}

/** Latest-demand CPU mesh ownership, not a worker implementation or GPU cache.
 * cook(request,{signal}) must be an asynchronous host port, not a synchronous
 * render-thread cooker. Metadata is frozen; typed samples given to the port are
 * a separate mutable copy, never the private identity snapshot. At most one
 * active + one pending snapshot, one port copy, and one current mesh are held.
 * request() is a source/demand-change CONTROL path, NOT a per-frame query:
 * even coalesced requests copy/scan/compare up to 1025^2 F64 samples (~8 MiB).
 * getReady()/getStatus() are frame-cheap, with no sample scan or sample copy.
 * Required accessors are rejected; this is not a security boundary for Proxies.
 * Returned mesh correctness/ownership is the port's responsibility. Stale plain
 * CPU payloads are dropped, not disposed as if they owned GPU resources.
 */
export function createPlanetMeshResidency({ cook } = {}) {
  if (typeof cook !== 'function') throw TypeError('Asynchronous mesh cook port required');
  let closed = false, desired = null, pending = null, running = null, ready = null;
  let failed = false, error = null, serial = 0, disposal = null;
  const check = () => { if (closed) throw Error('Planet mesh residency closed'); };
  function start() {
    if (closed || running || !pending) return;
    const demand = pending; pending = null;
    const job = { demand, controller: new AbortController(), promise: null }; running = job;
    job.promise = Promise.resolve().then(async () => {
      if (closed || job.controller.signal.aborted || desired !== demand) return;
      const request = demand.request;
      const portRequest = Object.freeze({ ...request, grid: Object.freeze({ ...request.grid, samples: copySamples(request.grid.samples) }) });
      const mesh = await cook(portRequest, { signal: job.controller.signal });
      if (closed || job.controller.signal.aborted || desired !== demand) return;
      if (!mesh || typeof mesh !== 'object') throw TypeError('Mesh cook must return a mesh object');
      ready = { demand, mesh }; failed = false; error = null;
    }).catch(failure => {
      if (!closed && !job.controller.signal.aborted && desired === demand) {
        failed = true; error = failure; ready = null;
      }
    }).finally(() => { if (running === job) running = null; start(); });
  }
  function request(input) {
    check();
    const next = snapshot(input);
    if (same(desired, next)) return false; // Including failures: retry is explicit.
    next.key = ++serial; desired = next; pending = next; ready = null; failed = false; error = null;
    running?.controller.abort(); start(); return true;
  }
  function retry() {
    check();
    if (!failed || !desired || running || pending) return false;
    failed = false; error = null; pending = desired; start(); return true;
  }
  async function whenIdle() { while (running) await running.promise; }
  function dispose() {
    if (disposal) return disposal;
    closed = true; pending = null; desired = null; ready = null; failed = false; error = null;
    running?.controller.abort(); disposal = whenIdle(); return disposal;
  }
  return Object.freeze({ request, retry, whenIdle, dispose,
    getReady: () => !closed && ready?.demand === desired ? ready.mesh : null,
    getStatus: () => Object.freeze({ state: closed ? 'closed' : failed ? 'error' : ready ? 'ready' : running || pending ? 'preparing' : 'idle',
      requestedKey: desired?.key ?? null, runningKey: running?.demand.key ?? null, pendingKey: pending?.key ?? null,
      readyKey: ready?.demand.key ?? null, generation: desired?.request.generation ?? null, error }) });
}
