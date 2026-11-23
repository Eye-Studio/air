const DEADLINE_MS = 30000;

function edge(value, max, label) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw RangeError(label);
  return value;
}

function bounds(value) {
  if (!value || typeof value !== 'object') throw TypeError('Geographic bounds required');
  const { latMin, latMax, lonMin, lonMax } = value;
  if (![latMin, latMax, lonMin, lonMax].every(v => typeof v === 'number' && Number.isFinite(v))
    || latMin < -90 || latMax > 90 || latMin >= latMax
    || lonMin >= lonMax || !Number.isFinite(lonMax - lonMin) || lonMax - lonMin > 360) {
    throw RangeError('Invalid geographic bounds');
  }
  return { latMin, latMax, lonMin, lonMax };
}

function layerGeometry(layer, label) {
  if (!layer || typeof layer !== 'object') throw TypeError(`${label} layer`);
  return {
    width: edge(layer.width, 512, 'Layer width must be 1..512'),
    height: edge(layer.height, 512, 'Layer height must be 1..512'),
    bounds: bounds(layer.bounds),
  };
}

/** Accept only fresh, whole, distinct RGBA snapshots; the caller relinquishes them. */
export function validateCompositeInput(input, { pixelReadback = false } = {}) {
  if (!input || typeof input !== 'object') throw TypeError('Composite input required');
  const width = edge(input.width, 1024, 'Atlas width must be 1..1024');
  const height = edge(input.height, 1024, 'Atlas height must be 1..1024');
  const targetBounds = bounds(input.bounds);
  const buffers = new Set();
  const images = new Set();
  const ImageBitmapCtor = globalThis.ImageBitmap;
  function layers(list, min, max, label) {
    if (!Array.isArray(list) || list.length < min || list.length > max) throw RangeError(`${label} count`);
    return Array.from(list, layer => {
      const geometry = layerGeometry(layer, label);
      if (pixelReadback) {
        const image = layer.image;
        if (!ImageBitmapCtor || !(image instanceof ImageBitmapCtor)
          || image.width !== geometry.width || image.height !== geometry.height
          || images.has(image)) {
          throw TypeError('Layers require distinct transferable ImageBitmap clones');
        }
        images.add(image);
        return { ...geometry, image };
      }
      const data = layer.data;
      if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)
        || !(data.buffer instanceof ArrayBuffer) || data.buffer.resizable
        || data.byteOffset !== 0 || data.byteLength !== geometry.width * geometry.height * 4
        || data.buffer.byteLength !== data.byteLength || buffers.has(data.buffer)) {
        throw TypeError('Layers require distinct whole transferable RGBA8 buffers');
      }
      buffers.add(data.buffer);
      return { ...geometry, data };
    });
  }
  const parents = layers(input.parents, 1, 4, 'Parent');
  const details = layers(input.details === undefined ? [] : input.details, 0, 8, 'Detail');
  const edgeFeatherTexels = input.edgeFeatherTexels === undefined ? 16 : input.edgeFeatherTexels;
  if (typeof edgeFeatherTexels !== 'number' || !Number.isFinite(edgeFeatherTexels)
    || edgeFeatherTexels < 0 || edgeFeatherTexels > 512) throw RangeError('Invalid edge feather');
  return {
    input: { width, height, bounds: targetBounds, parents, details, edgeFeatherTexels },
    transfer: pixelReadback ? [...images] : [...buffers],
    pixelReadback: pixelReadback === true,
  };
}

function browserWorker() {
  const url = typeof __AIR_PLANET_COMPOSITOR_WORKER_URL__ === 'string'
    ? __AIR_PLANET_COMPOSITOR_WORKER_URL__
    : new URL('./planet-detail-compositor-worker.mjs', import.meta.url);
  return new Worker(url, { type: 'module' });
}

/** One worker per publication, no retries or main-thread fallback. Never owns cache originals. */
export function composeDetailInWorker(input, {
  signal, createWorker = browserWorker, pixelReadback = false,
} = {}) {
  return new Promise((resolve, reject) => {
    let worker, timer, settled = false;
    const listeners = [];
    function finish(error, data, success = false) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      for (const [type, listener] of listeners) {
        try { worker.removeEventListener(type, listener); } catch { /* Still terminate a broken port. */ }
      }
      if (worker) {
        try { worker.terminate(); } catch { /* Cleanup must not replace the original result. */ }
      }
      if (success) resolve(data); else reject(error);
    }
    const onAbort = () => finish(signal.reason);
    try {
      if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
        || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
        throw TypeError('Invalid abort signal');
      }
      if (signal?.aborted) { reject(signal.reason); return; }
      const validated = validateCompositeInput(input, { pixelReadback: pixelReadback === true });
      if (typeof createWorker !== 'function') throw TypeError('createWorker must be a function');
      worker = createWorker();
      if (!worker || typeof worker.postMessage !== 'function' || typeof worker.terminate !== 'function'
        || typeof worker.addEventListener !== 'function' || typeof worker.removeEventListener !== 'function') {
        throw TypeError('Invalid compositor worker port');
      }
      const onMessage = event => {
        try {
          const message = event.data;
          if (message?.type === 'error') {
            if (!['Error', 'TypeError', 'RangeError'].includes(message.name)
              || typeof message.message !== 'string' || message.message.length > 2048) {
              throw TypeError('Malformed compositor worker error');
            }
            const error = new Error(message.message); error.name = message.name;
            finish(error); return;
          }
          const data = message?.data;
          if (message?.type !== 'result' || message.width !== validated.input.width
            || message.height !== validated.input.height || !(data instanceof Uint8ClampedArray)
            || !(data.buffer instanceof ArrayBuffer) || data.byteOffset !== 0
            || data.byteLength !== validated.input.width * validated.input.height * 4
            || data.buffer.byteLength !== data.byteLength) throw TypeError('Malformed compositor worker result');
          finish(undefined, data, true);
        } catch (error) { finish(error); }
      };
      const onError = event => {
        event.preventDefault?.();
        finish(event.error ?? new Error(typeof event.message === 'string'
          ? event.message.slice(0, 2048) : 'Compositor worker error'));
      };
      const onMessageError = event => finish(event.error ?? new Error('Compositor worker messageerror'));
      for (const [type, listener] of [['message', onMessage], ['error', onError], ['messageerror', onMessageError]]) {
        listeners.push([type, listener]); worker.addEventListener(type, listener);
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        const error = new Error(`Compositor worker deadline exceeded (${DEADLINE_MS}ms)`);
        error.name = 'TimeoutError'; finish(error);
      }, DEADLINE_MS);
      // Factory construction may synchronously abort the caller's signal.
      if (signal?.aborted) { onAbort(); return; }
      worker.postMessage({
        type: 'compose',
        input: validated.input,
        pixelReadback: validated.pixelReadback,
      }, validated.transfer);
    } catch (error) { finish(error); }
  });
}
