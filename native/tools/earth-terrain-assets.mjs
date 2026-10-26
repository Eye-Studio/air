import { readFileSync, statSync, realpathSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

/** Permanent Earth-spawn cooked DEM under the repository asset root. */
export const EARTH_SPAWN_MANIFEST_REL = 'assets/world/terrain/patches/earth-spawn-z14.json';

const TERRAIN_ENGINE_FILES = Object.freeze([
  'terrain/height-grid.js',
  'terrain/runtime-patch.js',
  'terrain/asset-loader.js',
]);

const DEFAULT_FETCH_MAX_BYTES = 12 * 1024 * 1024;

/** Repo root for this worktree (`native/tools` → ../..). */
export function resolveDefaultAssetRoot() {
  return fileURLToPath(new URL('../..', import.meta.url));
}

function requireAssetRootDirectory(assetRoot) {
  if (typeof assetRoot !== 'string' || assetRoot.length === 0) {
    throw new TypeError('assetRoot must be a non-empty string');
  }
  const root = resolve(assetRoot);
  let info;
  try {
    info = statSync(root);
  } catch (error) {
    const err = new Error(`assetRoot missing or unreadable: ${root}`);
    err.cause = error;
    throw err;
  }
  if (!info.isDirectory()) {
    throw new Error(`assetRoot is not a directory: ${root}`);
  }
  return realpathSync(root);
}

function assertInsideRoot(root, candidate) {
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
    throw new Error(`asset fetch: path escapes asset root (${candidate})`);
  }
  return candidate;
}

/**
 * Map a loader URL to a file under assetRoot. Rejects network schemes and traversal.
 * Accepts `/assets/...`, `assets/...`, or file: URLs already under the root.
 */
export function resolveAssetRootPath(assetRoot, url) {
  const root = requireAssetRootDirectory(assetRoot);
  const raw = String(url ?? '');
  if (!raw || raw.includes('\0')) {
    throw new Error('asset fetch: invalid URL');
  }
  if (/^\/\//.test(raw) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(raw)) {
    if (!/^file:/i.test(raw)) {
      throw new Error(`asset fetch: network/remote URL rejected (${raw})`);
    }
    const filePath = fileURLToPath(raw);
    return assertInsideRoot(root, resolve(filePath));
  }
  const trimmed = raw.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!trimmed || trimmed.split('/').some((part) => part === '..' || part === '')) {
    throw new Error(`asset fetch: path traversal rejected (${raw})`);
  }
  return assertInsideRoot(root, resolve(root, ...trimmed.split('/')));
}

/**
 * Fetch port that reads ONLY files under assetRoot (no network). Bound size before read.
 * Returns real Response/ArrayBuffer so engine instanceof checks succeed with host globals.
 */
export function createAssetRootFetch(assetRoot, { maxBytes = DEFAULT_FETCH_MAX_BYTES } = {}) {
  const root = requireAssetRootDirectory(assetRoot);
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError('createAssetRootFetch: maxBytes must be a positive safe integer');
  }
  return async function assetRootFetch(url, init = {}) {
    const signal = init?.signal;
    if (signal?.aborted) throw signal.reason || new Error('asset fetch aborted');
    const full = resolveAssetRootPath(root, url);
    let info;
    try {
      info = statSync(full);
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        return new Response(null, { status: 404, statusText: 'Not Found' });
      }
      const err = new Error(`asset fetch: read error for ${full}`);
      err.cause = error;
      throw err;
    }
    if (!info.isFile()) {
      return new Response(null, { status: 404, statusText: 'Not Found' });
    }
    assertInsideRoot(root,realpathSync(full));
    if (info.size > maxBytes) {
      throw new Error(`asset fetch: ${full} size ${info.size} exceeds bound ${maxBytes}`);
    }
    if (info.size === 0) {
      throw new Error(`asset fetch: empty file ${full}`);
    }
    if (signal?.aborted) throw signal.reason || new Error('asset fetch aborted');
    let bytes;
    try {
      bytes = readFileSync(full);
    } catch (error) {
      const err = new Error(`asset fetch: failed reading ${full}`);
      err.cause = error;
      throw err;
    }
    if (bytes.byteLength > maxBytes) {
      throw new Error(`asset fetch: ${full} bytes exceed bound ${maxBytes}`);
    }
    if (signal?.aborted) throw signal.reason || new Error('asset fetch aborted');
    return new Response(bytes, {
      status: 200,
      statusText: 'OK',
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(bytes.byteLength),
      },
    });
  };
}

/**
 * Node vm host with HOST ArrayBuffer / typed arrays / TextDecoder / AbortController /
 * timers / WebCrypto so engine asset-loader instanceof checks stay valid.
 */
export function createEngineVmHost(extras = {}) {
  const window = {};
  const context = vm.createContext({
    window,
    ArrayBuffer,
    SharedArrayBuffer: globalThis.SharedArrayBuffer,
    Uint8Array,
    Int8Array,
    Uint16Array,
    Int16Array,
    Uint32Array,
    Int32Array,
    Float32Array,
    Float64Array,
    DataView,
    TextDecoder,
    TextEncoder,
    AbortController,
    setTimeout,
    clearTimeout,
    crypto: webcrypto,
    ...extras,
  });
  return { context, window };
}

export function loadEngineScripts(context, relativeEngineFiles, {
  engineRoot = join(resolveDefaultAssetRoot(), 'engine'),
} = {}) {
  if (!context || typeof context !== 'object') {
    throw new TypeError('loadEngineScripts requires a vm context');
  }
  if (!Array.isArray(relativeEngineFiles) || relativeEngineFiles.length === 0) {
    throw new TypeError('loadEngineScripts requires engine file paths');
  }
  const root = resolve(engineRoot);
  requireAssetRootDirectory(root);
  for (const rel of relativeEngineFiles) {
    if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.split(/[/\\]/).includes('..')) {
      throw new Error(`loadEngineScripts: unsafe engine path ${rel}`);
    }
    const full = assertInsideRoot(root, resolve(root, rel));
    vm.runInContext(readFileSync(full, 'utf8'), context, { filename: full });
  }
  return context;
}

/** Load height-grid + runtime-patch + asset-loader into an existing host context. */
export function loadTerrainEngine(context) {
  return loadEngineScripts(context, TERRAIN_ENGINE_FILES);
}

/**
 * Load the permanent Earth-spawn DEM via the real EngineTerrainAssetLoader.
 * Missing assets / SHA mismatch fail; never synthesizes a sphere fallback.
 */
export async function loadEarthSpawnPatch({
  assetRoot = resolveDefaultAssetRoot(),
  window: win,
  context,
  manifestRel = EARTH_SPAWN_MANIFEST_REL,
  fetchImpl,
  cryptoApi = webcrypto,
  timeoutMs,
} = {}) {
  const root = requireAssetRootDirectory(assetRoot);
  let hostWindow = win;
  let hostContext = context;
  if (!hostWindow?.EngineTerrainAssetLoader) {
    const host = createEngineVmHost();
    hostContext = host.context;
    hostWindow = host.window;
    loadTerrainEngine(hostContext);
  }
  const loader = hostWindow.EngineTerrainAssetLoader;
  if (!loader?.load) {
    throw new Error('EngineTerrainAssetLoader missing after engine script load');
  }
  const fetchPort = fetchImpl || createAssetRootFetch(root);
  const manifestUrl = `/${String(manifestRel).replace(/^\/+/, '').replace(/\\/g, '/')}`;
  const patch = await loader.load({
    manifestUrl,
    fetch: fetchPort,
    crypto: cryptoApi,
    runtimePatch: hostWindow.EngineTerrainRuntimePatch,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  if (!patch?.queryLocal || !patch?.localToWorld || !patch?.frame) {
    throw new Error('Earth DEM runtime patch missing queryLocal/localToWorld/frame');
  }
  return patch;
}

export function assetFileUrl(assetRoot, relPath) {
  return pathToFileURL(resolveAssetRootPath(assetRoot, relPath)).href;
}

export function engineToolsDir() {
  return dirname(fileURLToPath(import.meta.url));
}
