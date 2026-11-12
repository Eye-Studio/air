/** Explicit same-origin point-service port for file-host diagnostics only. */
export function createPointProfileFetch(origin, { fetch: fetchPort = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash
      || typeof fetchPort !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw TypeError('HTTPS origin and bounded point fetch required');
  }
  return async (path, init = {}) => {
    if (typeof path !== 'string' || !/^\/world-data\/terrain-detail\/copernicus-point-v1\/regions\/\d+\/\d+\/\d+\.(json|bin)$/.test(path)) {
      throw TypeError('Point region metadata/binary path required');
    }
    const signal = AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
    signal.throwIfAborted();
    let response;
    try {
      response = await fetchPort(new URL(path, base), { ...init, signal, credentials: 'omit', redirect: 'error' });
    } catch (error) {
      signal.throwIfAborted();
      const code = error?.cause?.code;
      if (typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code))
        throw new Error(`Point profile transport ${code}`, { cause: error });
      throw error;
    }
    const limit = path.endsWith('.json') ? 128 * 1024 : 8 * 1024 * 1024;
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel(); throw RangeError('Point profile response budget');
    }
    signal.throwIfAborted();
    if (!response.body) return response;
    let length = 0;
    const body = response.body.pipeThrough(new TransformStream({ transform(chunk, controller) {
      signal.throwIfAborted(); length += chunk.byteLength;
      if (length > limit) throw RangeError('Point profile decoded response budget');
      controller.enqueue(chunk);
    } }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
