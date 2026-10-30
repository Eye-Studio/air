import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

const ROOT = '/world-data/imagery-detail/worldcover-annual-v3';
const FIXTURE = Object.freeze({ z: 12, x: 4952, y: 779 });
const META_PATH = `${ROOT}/tiles/${FIXTURE.z}/${FIXTURE.x}/${FIXTURE.y}.json`;
const PNG_PATH = `${ROOT}/tiles/${FIXTURE.z}/${FIXTURE.x}/${FIXTURE.y}.png`;
const PNG_FILE = `tiles/${FIXTURE.z}/${FIXTURE.x}/${FIXTURE.y}.png`;
const KEY = `imagery/${FIXTURE.z}/${FIXTURE.x}/${FIXTURE.y}`;
const JSON_LIMIT = 16 * 1024;
const PNG_LIMIT = 2 * 1024 * 1024;
const FETCH_CAP_MS = 30000;
const PNG_SIG = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SHA = /^[a-f0-9]{64}$/;
const PENDING = new Set(['queued', 'preparing', 'checking']);

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (ms <= 0) { resolve(); return; }
  const timer = setTimeout(resolve, ms);
  const onAbort = () => { clearTimeout(timer); reject(signal.reason || Error('World data wait aborted')); };
  if (signal) {
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
  }
});

function assertRootHttps(address) {
  let url;
  try { url = new URL(address); }
  catch { throw Error('World data address must be a plain HTTPS root URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || (url.pathname !== '/' && url.pathname !== '')) {
    throw Error('World data address must be a plain HTTPS root URL');
  }
  return new URL(url.origin + '/');
}

function marker(response) {
  if (response.headers.get('x-air-world-data') !== '1') throw Error('World data marker missing');
}

async function release(response, reader, error) {
  try {
    if (reader) await reader.cancel(error).catch(() => {});
    else if (response?.body) await response.body.cancel(error).catch(() => {});
  } catch { /* already released */ }
}

async function readExact(response, expected, limit, label) {
  let reader;
  try {
    const declared = response.headers.get('content-length');
    if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) <= 0
      || (expected != null ? Number(declared) !== expected : Number(declared) > limit))) {
      throw Error(`World data size: ${label}`);
    }
    if (!response.body) throw Error(`World data body: ${label}`);
    reader = response.body.getReader();
    const max = expected ?? limit;
    const bytes = new Uint8Array(max);
    let used = 0, chunks = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || ++chunks > 16384 || used + value.byteLength > max) {
        throw Error(`World data transfer budget: ${label}`);
      }
      bytes.set(value, used);
      used += value.byteLength;
    }
    if (expected != null) {
      if (used !== expected) throw Error(`World data truncated: ${label}`);
      return bytes;
    }
    return bytes.subarray(0, used);
  } catch (error) {
    await release(response, reader, error);
    throw error;
  } finally {
    reader?.releaseLock();
  }
}

async function fetchOnce(fetcher, url, { method = 'GET', remainingMs, limit, expectedBytes, requirePng } = {}) {
  const budget = Math.min(FETCH_CAP_MS, Math.max(1, remainingMs));
  const controller = new AbortController();
  let response, timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Error(`World data timeout: ${url.pathname}`));
    }, budget);
  });
  try {
    return await Promise.race([deadline, (async () => {
      response = await fetcher(url, {
        method, cache: 'no-store', redirect: 'error', signal: controller.signal,
      });
      if (controller.signal.aborted) {
        await release(response, null, controller.signal.reason);
        controller.signal.throwIfAborted();
      }
      if (response.redirected || (response.url && response.url !== url.href)) {
        throw Error(`World data redirect: ${url.pathname}`);
      }
      marker(response);
      if (method === 'HEAD') {
        await release(response, null, Error('World data HEAD discards body'));
        return { status: response.status, headers: response.headers, bytes: null };
      }
      if (requirePng) {
        const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (type !== 'image/png') throw Error('World data PNG type');
      }
      if (!response.ok && !(method === 'GET' && response.status === 202)) {
        throw Error(`World data HTTP ${response.status}: ${url.pathname}`);
      }
      const bytes = await readExact(response, expectedBytes, limit, url.pathname);
      return { status: response.status, headers: response.headers, bytes };
    })()]);
  } catch (error) {
    controller.abort();
    await release(response, null, error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseReady(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 2 || bytes.byteLength > JSON_LIMIT) {
    throw Error('World data metadata budget');
  }
  let meta;
  try { meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('World data metadata JSON'); }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw Error('World data metadata');
  if (meta.root !== ROOT || meta.status !== 'ready' || meta.key !== KEY) {
    throw Error('World data ready identity');
  }
  const entry = meta.entry;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)
    || entry.file !== PNG_FILE
    || !Number.isInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > PNG_LIMIT
    || !SHA.test(entry.sha256)) {
    throw Error('World data ready entry');
  }
  return entry;
}

function assertPng(bytes, entry) {
  if (bytes.byteLength !== entry.bytes || sha256(bytes) !== entry.sha256) {
    throw Error('World data PNG integrity');
  }
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) throw Error('World data PNG signature');
  }
  // Inspect IHDR before invoking a decoder that allocates from untrusted dimensions.
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.length < 33 || header.toString('ascii', 12, 16) !== 'IHDR'
    || header.readUInt32BE(16) !== 512 || header.readUInt32BE(20) !== 512) {
    throw Error('World data PNG dimensions');
  }
  const image = PNG.sync.read(Buffer.from(bytes), { checkCRC: true });
  if (image.width !== 512 || image.height !== 512) throw Error('World data PNG dimensions');
}

function remaining(deadline) {
  return deadline - Date.now();
}

/** Bounded HTTPS probe for the known Moscow world-data fixture. Not a deployment claim. */
export async function verifyWorldDataRelease(address, {
  fetcher = globalThis.fetch,
  prepare = false,
  pollIntervalMs = 3000,
  maxWaitMs = 210000,
} = {}) {
  if (typeof fetcher !== 'function') throw TypeError('World data fetcher');
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 0 || pollIntervalMs > 60000
    || !Number.isInteger(maxWaitMs) || maxWaitMs < 1 || maxWaitMs > 240000) {
    throw RangeError('World data wait budget');
  }
  const base = assertRootHttps(address);
  const metaUrl = new URL(META_PATH, base);
  const pngUrl = new URL(PNG_PATH, base);
  const started = Date.now();
  const deadline = started + maxWaitMs;

  if (!prepare) {
    const head = await fetchOnce(fetcher, metaUrl, {
      method: 'HEAD', remainingMs: Math.min(FETCH_CAP_MS, maxWaitMs),
    });
    if (head.status !== 200 && head.status !== 404) {
      throw Error(`World data HEAD HTTP ${head.status}`);
    }
    return {
      address: base.href,
      status: head.status === 200 ? 'ready' : 'absent',
      prepared: false,
    };
  }

  let entry;
  for (;;) {
    const left = remaining(deadline);
    if (left <= 0) throw Error('World data preparation deadline');
    const meta = await fetchOnce(fetcher, metaUrl, {
      method: 'GET', remainingMs: left, limit: JSON_LIMIT,
    });
    if (meta.status === 200) {
      entry = parseReady(meta.bytes);
      break;
    }
    if (meta.status !== 202) throw Error(`World data HTTP ${meta.status}: ${META_PATH}`);
    let state;
    try { state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(meta.bytes)); }
    catch { throw Error('World data pending JSON'); }
    if (!state || typeof state !== 'object' || !PENDING.has(state.status)
      || state.root !== ROOT || state.key !== KEY) {
      throw Error('World data pending state');
    }
    const wait = Math.min(pollIntervalMs, remaining(deadline));
    if (wait < 0 || remaining(deadline) <= 0) throw Error('World data preparation deadline');
    await sleep(wait);
    if (remaining(deadline) <= 0) throw Error('World data preparation deadline');
  }

  const left = remaining(deadline);
  if (left <= 0) throw Error('World data preparation deadline');
  const png = await fetchOnce(fetcher, pngUrl, {
    method: 'GET', remainingMs: left, limit: PNG_LIMIT, expectedBytes: entry.bytes, requirePng: true,
  });
  if (png.status !== 200) throw Error(`World data HTTP ${png.status}: ${PNG_PATH}`);
  assertPng(png.bytes, entry);
  return {
    address: base.href,
    status: 'ready',
    prepared: true,
    key: KEY,
    bytes: entry.bytes,
    sha256: entry.sha256,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const prepare = args.includes('--prepare');
  const site = args.find(arg => arg !== '--prepare');
  if (!site) {
    console.error(JSON.stringify({ error: 'Expected public HTTPS root URL' }));
    process.exit(1);
  }
  try {
    console.log(JSON.stringify(await verifyWorldDataRelease(site, { prepare })));
  } catch (error) {
    console.error(JSON.stringify({ error: error.message || String(error) }));
    process.exit(1);
  }
}
