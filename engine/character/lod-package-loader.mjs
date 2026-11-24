/**
 * Browser-safe optional shared LOD package reader.
 * Validates rig/hash/expected sizes for at most two optional levels
 * (medium + distant). Abortable fetch/decode. Missing or mismatched
 * packages keep full-only readiness. No renderer activation, no Node
 * imports, and no hardcoded QA filesystem paths.
 */
import {
  LOD_SIDECAR_FILENAME,
  OPTIONAL_LOD_LEVELS,
  STREAM_KEYS,
  fullOnlyReadiness,
  selectCharacterLod,
  validateLodPackageSidecar,
} from './lod-policy.mjs';

export const MAX_OPTIONAL_LOD_LEVELS = 2;
export const DEFAULT_MAX_SIDECAR_BYTES = 256 * 1024;
export const DEFAULT_MAX_STREAM_BYTES = 2 * 1024 * 1024;

function resolveCrypto(cryptoApi = globalThis.crypto) {
  if (!cryptoApi?.subtle?.digest) {
    throw new TypeError('Web Crypto subtle.digest required');
  }
  return cryptoApi;
}

function resolveFetch(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetch implementation required');
  }
  return fetchImpl;
}

function checkAbort(signal) {
  if (signal?.aborted) {
    const err = signal.reason instanceof Error
      ? signal.reason
      : new DOMException('The operation was aborted.', 'AbortError');
    throw err;
  }
}

function toArrayBuffer(buf) {
  if (buf instanceof ArrayBuffer) return buf;
  if (ArrayBuffer.isView(buf)) {
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  throw new TypeError('ArrayBuffer or TypedArray required');
}

/** Portable SHA-256 hex via Web Crypto (Node + browser). */
export async function sha256Hex(buf, cryptoApi = globalThis.crypto) {
  const digest = await resolveCrypto(cryptoApi).subtle.digest('SHA-256', toArrayBuffer(buf));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

export async function hashStreamBytes(buf, cryptoApi = globalThis.crypto) {
  const bytes = buf?.byteLength ?? buf?.length;
  if (!Number.isInteger(bytes) || bytes < 0) {
    throw new TypeError('Stream buffer with byteLength required');
  }
  return Object.freeze({ bytes, sha256: await sha256Hex(buf, cryptoApi) });
}

function joinUrl(base, ...parts) {
  let url = String(base).replace(/\/?$/, '/');
  for (let i = 0; i < parts.length; i++) {
    const part = String(parts[i]).replace(/^\/+/, '');
    const isLast = i === parts.length - 1;
    const segment = isLast ? part : part.replace(/\/?$/, '/');
    url = new URL(segment, url).href;
    if (!isLast && !url.endsWith('/')) url += '/';
  }
  return url;
}

async function readResponseBytes(response, maxBytes, label) {
  if (!response.ok) {
    await response.body?.cancel?.();
    throw new Error(`${label}-http-${response.status}`);
  }
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.();
    throw new Error(`${label}-budget`);
  }
  if (!response.body?.getReader) {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) throw new Error(`${label}-budget`);
    return new Uint8Array(ab);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes || chunks.length >= 16384) {
        throw new Error(`${label}-budget`);
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function boundLevels(levels) {
  const requested = Array.isArray(levels) && levels.length
    ? levels
    : [...OPTIONAL_LOD_LEVELS];
  const out = [];
  for (const id of requested) {
    if (!OPTIONAL_LOD_LEVELS.includes(id)) {
      throw new RangeError(`unsupported LOD level: ${id}`);
    }
    if (!out.includes(id)) out.push(id);
  }
  if (out.length > MAX_OPTIONAL_LOD_LEVELS) {
    throw new RangeError(`at most ${MAX_OPTIONAL_LOD_LEVELS} optional LOD levels`);
  }
  return Object.freeze(out);
}

async function verifyStreamBuffer(buf, expected, cryptoApi, label) {
  if (!expected || !Number.isInteger(expected.bytes) || typeof expected.sha256 !== 'string') {
    return { ok: false, issue: `${label}-expected-missing` };
  }
  if (buf.byteLength !== expected.bytes) {
    return { ok: false, issue: `${label}-size-mismatch` };
  }
  const sha256 = await sha256Hex(buf, cryptoApi);
  if (sha256 !== expected.sha256) {
    return { ok: false, issue: `${label}-hash-mismatch` };
  }
  return { ok: true, bytes: buf.byteLength, sha256 };
}

function failResult(issues, extra = {}) {
  return Object.freeze({
    ok: false,
    ready: false,
    readiness: fullOnlyReadiness(),
    sidecar: null,
    levels: Object.freeze({}),
    issues: Object.freeze([...issues]),
    claim: 'optional-package-reader-no-renderer-activation',
    ...extra,
  });
}

/**
 * Decode + validate an already-fetched sidecar JSON/object.
 * Does not fetch streams; used by tests and by the full loader.
 */
export function decodeLodPackageSidecar(raw, { expectStreams = null } = {}) {
  let sidecar = raw;
  if (typeof raw === 'string' || raw instanceof Uint8Array || raw instanceof ArrayBuffer
    || ArrayBuffer.isView(raw)) {
    const text = typeof raw === 'string'
      ? raw
      : new TextDecoder().decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    try {
      sidecar = JSON.parse(text);
    } catch {
      return { ok: false, issues: Object.freeze(['sidecar-json']), sidecar: null };
    }
  }
  const validation = validateLodPackageSidecar(sidecar, { expectStreams });
  return {
    ok: validation.ok,
    issues: Object.freeze([...validation.issues]),
    sidecar: validation.ok ? sidecar : null,
  };
}

/**
 * Optional package load. Caller supplies baseUrl (no hardcoded QA paths).
 * On any missing/mismatch/abort-after-start failure that is not AbortError
 * rethrow for caller abort: returns full-only readiness.
 */
export async function loadOptionalLodPackage({
  baseUrl,
  packageUrl = null,
  fetch: fetchImpl = globalThis.fetch,
  crypto: cryptoApi = globalThis.crypto,
  signal = undefined,
  loadStreams = true,
  levels = OPTIONAL_LOD_LEVELS,
  maxSidecarBytes = DEFAULT_MAX_SIDECAR_BYTES,
  maxStreamBytes = DEFAULT_MAX_STREAM_BYTES,
  expectStreams = null,
} = {}) {
  if (!baseUrl && !packageUrl) {
    return failResult(['base-url-missing']);
  }
  let fetchPort;
  let cryptoPort;
  let levelIds;
  try {
    fetchPort = resolveFetch(fetchImpl);
    cryptoPort = resolveCrypto(cryptoApi);
    levelIds = boundLevels(levels);
    if (!Number.isSafeInteger(maxSidecarBytes) || maxSidecarBytes <= 0) {
      throw new RangeError('positive maxSidecarBytes required');
    }
    if (!Number.isSafeInteger(maxStreamBytes) || maxStreamBytes <= 0) {
      throw new RangeError('positive maxStreamBytes required');
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return failResult([String(error.message || error)]);
  }

  const sidecarUrl = packageUrl || joinUrl(baseUrl, LOD_SIDECAR_FILENAME);
  const packageBase = baseUrl || new URL('.', sidecarUrl).href;

  try {
    checkAbort(signal);
    const sidecarRes = await fetchPort(sidecarUrl, {
      method: 'GET',
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    const sidecarBytes = await readResponseBytes(sidecarRes, maxSidecarBytes, 'sidecar');
    checkAbort(signal);
    const decoded = decodeLodPackageSidecar(sidecarBytes, { expectStreams });
    if (!decoded.ok) {
      return failResult(decoded.issues.length ? decoded.issues : ['sidecar-invalid']);
    }
    const sidecar = decoded.sidecar;
    const readiness = {
      full: true,
      medium: false,
      distant: false,
    };
    const loaded = {};

    if (loadStreams) {
      for (const levelId of levelIds) {
        const levelMeta = sidecar.levels?.[levelId];
        if (!levelMeta?.streams) {
          // Missing optional level keeps that slot unread (full fallback).
          continue;
        }
        const streams = {};
        let levelOk = true;
        const levelIssues = [];
        for (const key of STREAM_KEYS) {
          checkAbort(signal);
          const expected = levelMeta.streams[key];
          const streamCap = Math.min(maxStreamBytes, expected.bytes);
          if (expected.bytes > maxStreamBytes) {
            levelOk = false;
            levelIssues.push(`${levelId}-${key}-budget`);
            break;
          }
          const url = joinUrl(packageBase, levelId, `${key}.bin`);
          let bytes;
          try {
            const res = await fetchPort(url, {
              method: 'GET',
              signal,
              cache: 'no-store',
              credentials: 'omit',
              redirect: 'error',
            });
            bytes = await readResponseBytes(res, streamCap, `${levelId}-${key}`);
          } catch (error) {
            if (error?.name === 'AbortError') throw error;
            levelOk = false;
            levelIssues.push(`${levelId}-${key}-fetch`);
            break;
          }
          checkAbort(signal);
          const verified = await verifyStreamBuffer(
            bytes,
            expected,
            cryptoPort,
            `${levelId}-${key}`,
          );
          if (!verified.ok) {
            levelOk = false;
            levelIssues.push(verified.issue);
            break;
          }
          streams[key] = bytes;
        }
        if (levelOk) {
          readiness[levelId] = true;
          loaded[levelId] = Object.freeze({ streams: Object.freeze(streams) });
        } else if (levelIssues.length) {
          // Level rejected; keep full. Continue other levels independently.
          loaded[levelId] = Object.freeze({
            ok: false,
            issues: Object.freeze(levelIssues),
          });
        }
      }
    } else {
      // Metadata-only: advertise readiness only when level entries exist & validate.
      for (const levelId of levelIds) {
        if (sidecar.levels?.[levelId]?.streams) readiness[levelId] = true;
      }
    }

    const frozenReadiness = Object.freeze({ ...readiness });
    return Object.freeze({
      ok: true,
      ready: readiness.medium || readiness.distant,
      readiness: frozenReadiness,
      sidecar,
      levels: Object.freeze(loaded),
      issues: Object.freeze([]),
      claim: 'optional-package-reader-no-renderer-activation',
      select(projectedPixelSize, previousLevel = null) {
        return selectCharacterLod({
          projectedPixelSize,
          previousLevel,
          readiness: frozenReadiness,
        });
      },
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return failResult([String(error.message || error)]);
  }
}

/**
 * Convenience: verify in-memory level stream maps against sidecar expectations
 * (fixture tests; no fetch).
 */
export async function verifyLodLevelStreams(levelStreams, expectedStreams, cryptoApi = globalThis.crypto) {
  const issues = [];
  for (const key of STREAM_KEYS) {
    const buf = levelStreams?.[key];
    if (!buf) {
      issues.push(`${key}-missing`);
      continue;
    }
    const verified = await verifyStreamBuffer(buf, expectedStreams?.[key], cryptoApi, key);
    if (!verified.ok) issues.push(verified.issue);
  }
  return { ok: issues.length === 0, issues: Object.freeze(issues) };
}
