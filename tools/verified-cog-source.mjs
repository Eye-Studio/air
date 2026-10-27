import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const RANGE_LIMIT = 4 * 1024 * 1024;

async function json(path, value) {
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

/** Preparation-only COG source. Persist verified ranges, never silently fetch a full TIFF. */
export async function openVerifiedCogSource({ url, directory, fetch: fetchPort = globalThis.fetch,
  signal, maxBytes = 32 * 1024 * 1024, maxRequests = 128 } = {}) {
  const address = new URL(url);
  if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash)
    throw Error('COG source requires a plain HTTPS URL');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxRequests) || maxRequests < 1)
    throw RangeError('COG preparation budget');
  signal?.throwIfAborted();
  const headSignal = AbortSignal.any([signal, AbortSignal.timeout(30000)].filter(Boolean));
  const head = await fetchPort(url, { method: 'HEAD', redirect: 'error', signal: headSignal });
  if (!head.ok) throw Error(`COG metadata HTTP ${head.status}`);
  const size = Number(head.headers.get('content-length')), etag = head.headers.get('etag');
  if (!Number.isSafeInteger(size) || size < 1 || !etag || !/^"[^"\r\n]+"$/.test(etag)
    || head.headers.get('content-encoding') && head.headers.get('content-encoding') !== 'identity')
    throw Error('COG source identity unavailable');
  const path = join(directory, 'manifest.json');
  let manifest;
  try { manifest = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (manifest && (manifest.version !== 1 || manifest.url !== url || manifest.etag !== etag
    || manifest.sourceBytes !== size || !manifest.ranges || typeof manifest.ranges !== 'object'))
    throw Error('COG permanent source generation mismatch');
  await mkdir(directory, { recursive: true });
  if (!manifest) {
    manifest = { version: 1, url, etag, sourceBytes: size,
      lastModified: head.headers.get('last-modified'), ranges: {} };
    await json(path, manifest);
  }
  let transferred = 0, requests = 0, cachedBytes = 0, tail = Promise.resolve(), closed = false;
  async function read({ offset, length }, jobSignal) {
    signal?.throwIfAborted(); jobSignal?.throwIfAborted();
    if (closed) throw Error('COG source closed');
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1
      || length > RANGE_LIMIT || offset >= size || offset + length > size)
      throw RangeError('COG range budget');
    const key = `${offset}:${length}`, file = `${offset}-${length}.bin`;
    const entry = manifest.ranges[key];
    if (entry) {
      if (entry.file !== file || entry.bytes !== length || !/^[a-f0-9]{64}$/.test(entry.sha256))
        throw Error('COG range manifest invalid');
      const bytes = await readFile(join(directory, file));
      if (bytes.length !== length || hash(bytes) !== entry.sha256) throw Error('COG permanent range integrity');
      cachedBytes += bytes.length;
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    if (requests >= maxRequests || transferred + length > maxBytes) throw Error('COG transfer budget exhausted');
    requests++;
    const signals = [signal, jobSignal, AbortSignal.timeout(30000)].filter(Boolean);
    const response = await fetchPort(url, { redirect: 'error', signal: AbortSignal.any(signals),
      headers: { Range: `bytes=${offset}-${offset + length - 1}`, 'If-Match': etag, 'Accept-Encoding': 'identity' } });
    if (response.status !== 206 || response.headers.get('etag') !== etag
      || response.headers.get('content-range') !== `bytes ${offset}-${offset + length - 1}/${size}`
      || response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity') {
      await response.body?.cancel(); throw Error('COG refused exact immutable range');
    }
    const reader = response.body.getReader(), bytes = new Uint8Array(length);
    let used = 0, chunks = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        transferred += value.length;
        if (++chunks > 4096 || used + value.length > length || transferred > maxBytes)
          throw Error('COG decoded range exceeds budget');
        bytes.set(value, used); used += value.length;
      }
      if (used !== length) throw Error('COG range truncated');
      signal?.throwIfAborted(); jobSignal?.throwIfAborted();
    } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
    // Unknown partial files are preserved, not overwritten as if trusted cache.
    try { await writeFile(join(directory, file), bytes, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const previous = await readFile(join(directory, file));
      if (previous.length !== bytes.length || hash(previous) !== hash(bytes)) throw Error('COG foreign existing range');
    }
    manifest.ranges[key] = { file, bytes: length, sha256: hash(bytes) };
    await json(path, manifest);
    return bytes.buffer;
  }
  return {
    get fileSize() { return size; },
    fetch(slices, jobSignal) {
      const task = tail.then(async () => {
        const output = [];
        for (const slice of slices) {
          if (!Number.isSafeInteger(slice.length) || slice.length < 1 || slice.length > 10 * 1024 * 1024
            || !Number.isSafeInteger(slice.offset) || slice.offset < 0 || slice.offset + slice.length > size)
            throw RangeError('COG range budget');
          if (slice.length <= RANGE_LIMIT) output.push(await read(slice, jobSignal));
          else {
            // Large compressed TIFF blocks still use bounded network/persistent range pieces.
            const bytes = new Uint8Array(slice.length);
            for (let offset = 0; offset < slice.length; offset += RANGE_LIMIT) {
              const piece = await read({ offset: slice.offset + offset,
                length: Math.min(RANGE_LIMIT, slice.length - offset) }, jobSignal);
              bytes.set(new Uint8Array(piece), offset);
            }
            output.push(bytes.buffer);
          }
        }
        return output;
      });
      tail = task.catch(() => {});
      return task;
    },
    async close() { await tail; closed = true; },
    stats() { return { sourceBytes: size, etag, transferred, requests, cachedBytes,
      ranges: Object.keys(manifest.ranges).length }; },
  };
}
