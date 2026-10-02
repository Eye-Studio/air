(function () {
  /**
   * Host-injected fetch port for cooked DEM patches.
   * Pure load: validate manifest/binary, SHA-256, budgets; never invents heights.
   */
  const DEFAULT_MANIFEST_URL = '/assets/world/terrain/patches/earth-spawn-z14.json';
  const MAX_MANIFEST_BYTES = 512 * 1024;
  const MAX_MESH_BYTES = 12 * 1024 * 1024;
  const DEFAULT_TIMEOUT_MS = 20000;
  const SAFE_MESH_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,190}\.mesh\.bin$/;

  function fail(message) {
    const err = new Error(`EngineTerrainAssetLoader: ${message}`);
    err.code = 'terrain-asset';
    throw err;
  }

  function resolveCrypto(cryptoApi) {
    if (cryptoApi?.subtle) return cryptoApi;
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) return globalThis.crypto;
    fail('crypto.subtle required (inject WebCrypto)');
  }

  function resolveFetch(fetchImpl) {
    if (typeof fetchImpl === 'function') return fetchImpl;
    if (typeof fetch === 'function') return fetch.bind(globalThis);
    fail('fetch required (inject host fetch)');
  }

  function resolveRuntime(runtimePatch) {
    if (runtimePatch?.load) return runtimePatch;
    if (typeof window !== 'undefined' && window.EngineTerrainRuntimePatch?.load) {
      return window.EngineTerrainRuntimePatch;
    }
    fail('EngineTerrainRuntimePatch.load required');
  }

  function basenameOnly(file) {
    if (typeof file !== 'string' || !file) fail('mesh.file required');
    if (file.includes('/') || file.includes('\\') || file.includes('..') || file.includes('\0')) {
      fail('mesh.file path traversal rejected');
    }
    if (!SAFE_MESH_FILE.test(file)) fail('mesh.file filename rejected');
    return file;
  }

  function joinManifestDir(manifestUrl, fileName) {
    const base = String(manifestUrl);
    const cut = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
    const dir = cut >= 0 ? base.slice(0, cut + 1) : '';
    return `${dir}${fileName}`;
  }

  function withTimeout(signal, timeoutMs) {
    if (!(timeoutMs > 0)) return { signal: signal || undefined, cancel() {} };
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => {
      controller.abort(new Error(`terrain asset timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    return {
      signal: controller.signal,
      cancel() {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      },
    };
  }

  function checkAbort(signal) {
    if (signal?.aborted) throw signal.reason || new Error('terrain asset aborted');
  }

  async function readResponseBytes(response, maxBytes, label) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) fail(`${label}: invalid byte budget`);
    if (!response || typeof response.ok !== 'boolean') fail(`${label}: invalid response`);
    if (!response.ok) fail(`${label}: HTTP ${response.status}`);
    const lenHeader = response.headers?.get?.('content-length');
    if (lenHeader != null && lenHeader !== '') {
      const n = Number(lenHeader);
      if (Number.isFinite(n) && n > maxBytes) {
        await response.body?.cancel?.().catch(() => {});
        fail(`${label}: content-length ${n} exceeds ${maxBytes}`);
      }
    }
    let buffer;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) fail(`${label}: streamed body exceeds ${maxBytes}`);
          chunks.push(value);
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      buffer = bytes.buffer;
    } else {
      buffer = await response.arrayBuffer();
    }
    if (!(buffer instanceof ArrayBuffer)) fail(`${label}: expected ArrayBuffer`);
    if (buffer.byteLength > maxBytes) fail(`${label}: ${buffer.byteLength} bytes exceeds ${maxBytes}`);
    if (buffer.byteLength === 0) fail(`${label}: empty body`);
    return buffer;
  }

  function parseManifest(bytes) {
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      fail('manifest is not valid UTF-8');
    }
    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch {
      fail('manifest JSON parse failed');
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      fail('manifest must be an object');
    }
    if (manifest.version !== 1) fail('unsupported manifest version');
    if (!manifest.mesh || typeof manifest.mesh !== 'object') fail('manifest.mesh required');
    basenameOnly(manifest.mesh.file);
    const sha = manifest.meshSha256;
    if (typeof sha !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha)) {
      fail('manifest.meshSha256 must be 64 hex chars');
    }
    return manifest;
  }

  async function sha256Hex(buffer, cryptoApi) {
    const digest = await resolveCrypto(cryptoApi).subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }

  /**
   * @param {object} [opts]
   * @param {string} [opts.manifestUrl]
   * @param {typeof fetch} [opts.fetch]
   * @param {Crypto} [opts.crypto]
   * @param {AbortSignal} [opts.signal]
   * @param {number} [opts.timeoutMs]
   * @param {number} [opts.maxManifestBytes]
   * @param {number} [opts.maxMeshBytes]
   * @param {object} [opts.runtimePatch]
   * @returns {Promise<object>} loaded EngineTerrainRuntimePatch result
   */
  async function load(opts = {}) {
    const manifestUrl = opts.manifestUrl || DEFAULT_MANIFEST_URL;
    const fetchImpl = resolveFetch(opts.fetch);
    const runtime = resolveRuntime(opts.runtimePatch);
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxManifest = opts.maxManifestBytes ?? MAX_MANIFEST_BYTES;
    const maxMesh = opts.maxMeshBytes ?? MAX_MESH_BYTES;
    for (const budget of [maxManifest, maxMesh]) {
      if (!Number.isSafeInteger(budget) || budget <= 0) fail('invalid byte budget');
    }
    // Zero explicitly disables the deadline; avoid platform timer coercion/clamping.
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)
      || timeoutMs < 0 || timeoutMs > 2147483647) fail('invalid timeoutMs');
    const gate = withTimeout(opts.signal, timeoutMs);
    try {
      checkAbort(gate.signal);
      const manifestRes = await fetchImpl(manifestUrl, {
        method: 'GET',
        signal: gate.signal,
        cache: 'no-cache',
      });
      const manifestBytes = await readResponseBytes(manifestRes, maxManifest, 'manifest');
      checkAbort(gate.signal);
      const manifest = parseManifest(manifestBytes);
      const meshUrl = joinManifestDir(manifestUrl, basenameOnly(manifest.mesh.file));
      const meshRes = await fetchImpl(meshUrl, {
        method: 'GET',
        signal: gate.signal,
        cache: 'no-cache',
      });
      const meshBytes = await readResponseBytes(meshRes, maxMesh, 'mesh');
      checkAbort(gate.signal);
      const digest = await sha256Hex(meshBytes, opts.crypto);
      checkAbort(gate.signal);
      if (digest.toLowerCase() !== String(manifest.meshSha256).toLowerCase()) {
        fail(`mesh SHA-256 mismatch (got ${digest})`);
      }
      const patch = runtime.load(manifest, meshBytes);
      if (!patch?.queryLocal) fail('runtime load did not return a queryable patch');
      return patch;
    } finally {
      gate.cancel();
    }
  }

  async function loadDefaultEarthSpawn(opts = {}) {
    return load({ ...opts, manifestUrl: opts.manifestUrl || DEFAULT_MANIFEST_URL });
  }

  const api = {
    DEFAULT_MANIFEST_URL,
    MAX_MANIFEST_BYTES,
    MAX_MESH_BYTES,
    DEFAULT_TIMEOUT_MS,
    load,
    loadDefaultEarthSpawn,
  };

  if (typeof window !== 'undefined') window.EngineTerrainAssetLoader = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
