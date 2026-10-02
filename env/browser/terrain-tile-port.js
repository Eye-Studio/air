(function () {
  'use strict';
  const MAX_ENCODED_BYTES = 1024 * 1024;
  let active = 0;

  function create({ rootUrl, expectedSha, fetch: fetchPort = globalThis.fetch,
    decode = globalThis.window?.EngineTerrainNumericPng?.decode,
    crypto = globalThis.crypto, timeoutMs = 20000 } = {}) {
    if (typeof rootUrl !== 'string' || !rootUrl || /[?#]/.test(rootUrl)) throw new TypeError('tile rootUrl required');
    if (typeof expectedSha !== 'function' || typeof fetchPort !== 'function'
      || typeof decode !== 'function' || !crypto?.subtle) throw new TypeError('tile integrity/fetch/decode ports required');
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new RangeError('invalid tile timeout');

    async function loadTile({ z, x, y, signal } = {}) {
      if (!Number.isInteger(z) || z < 0 || z > 15 || !Number.isInteger(x)
        || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
        throw new RangeError('invalid tile coordinates');
      }
      if (signal != null && (typeof signal.aborted !== 'boolean'
        || typeof signal.addEventListener !== 'function'
        || typeof signal.removeEventListener !== 'function')) throw new TypeError('invalid tile signal');
      const sha = expectedSha({ z, x, y });
      if (typeof sha !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha)) throw new Error('tile SHA256 missing or invalid');
      if (active >= 2) throw new Error('terrain tile host concurrency exhausted');
      active++;
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => controller.abort(new Error('terrain tile timeout')), timeoutMs);
      let reader;
      let response;
      const cancelReader = () => { reader?.cancel(controller.signal.reason).catch(() => {}); };
      const check = () => { if (controller.signal.aborted) throw controller.signal.reason; };
      const operation = (async () => { try {
        check();
        response = await fetchPort(`${rootUrl.replace(/\/$/, '')}/${z}/${x}/${y}.png`, {
          signal: controller.signal, cache: 'force-cache',
        });
        check();
        if (!response?.ok) throw new Error(`terrain tile HTTP ${response?.status}`);
        const length = response.headers?.get('content-length');
        if (length != null && Number(length) > MAX_ENCODED_BYTES) {
          throw new RangeError('encoded terrain tile exceeds byte budget');
        }
        if (!response.body?.getReader) throw new Error('streaming tile response required');
        reader = response.body.getReader();
        controller.signal.addEventListener('abort', cancelReader, { once: true });
        const storage = new Uint8Array(MAX_ENCODED_BYTES);
        let size = 0;
        let chunks = 0;
        for (;;) {
          check();
          const { value, done } = await reader.read();
          check();
          if (done) break;
          if (!ArrayBuffer.isView(value) || Object.prototype.toString.call(value) !== '[object Uint8Array]') throw new TypeError('tile stream must return bytes');
          if (++chunks > 4096) throw new RangeError('terrain tile chunk budget exceeded');
          size += value.byteLength;
          if (size > MAX_ENCODED_BYTES) throw new RangeError('encoded terrain tile exceeds byte budget');
          storage.set(value, size - value.byteLength);
        }
        const bytes = storage.subarray(0, size);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        check();
        const actual = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
        if (actual !== sha.toLowerCase()) throw new Error('terrain tile SHA256 mismatch');
        const tile = await decode(bytes, { signal: controller.signal });
        check();
        return tile;
      } catch (error) {
        if (reader) reader.cancel(error).catch(() => {});
        else response?.body?.cancel(error).catch(() => {});
        throw error;
      } finally {
        reader?.releaseLock();
        controller.signal.removeEventListener('abort', cancelReader);
        active--;
      }
      })();
      // Return promptly on abort, but retain the actual operation's concurrency
      // slot until terminal: an uncooperative host cannot spawn unlimited work.
      let rejectAbort;
      const cancelled = new Promise((_, reject) => { rejectAbort = () => reject(controller.signal.reason); });
      controller.signal.addEventListener('abort', rejectAbort, { once: true });
      if (controller.signal.aborted) rejectAbort();
      try { return await Promise.race([operation, cancelled]); }
      finally {
        controller.signal.removeEventListener('abort', rejectAbort);
        signal?.removeEventListener('abort', abort);
        clearTimeout(timer);
      }
    }
    return { loadTile };
  }
  const api = { create, MAX_ENCODED_BYTES };
  if (typeof window !== 'undefined') window.EngineTerrainBrowserTilePort = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
