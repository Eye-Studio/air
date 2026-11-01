import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeImmutableAsset } from './immutable-asset.mjs';
import { replaceFile } from './replace-file.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const RANGE_LIMIT = 4 * 1024 * 1024;
const TRANSFER_PIECE = 256 * 1024;

async function json(path, value) {
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n');
  await replaceFile(path + '.tmp', path);
}

/** Preparation-only COG source. Persist verified ranges, never silently fetch a full TIFF. */
export async function openVerifiedCogSource({ url, directory, fetch: fetchPort = globalThis.fetch,
  signal, maxBytes = 32 * 1024 * 1024, maxRequests = 128, readBlockBytes = 0 } = {}) {
  const address = new URL(url);
  if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash)
    throw Error('COG source requires a plain HTTPS URL');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxRequests) || maxRequests < 1)
    throw RangeError('COG preparation budget');
  if (!Number.isInteger(readBlockBytes) || readBlockBytes !== 0
    && (readBlockBytes < 4096 || readBlockBytes > TRANSFER_PIECE || (readBlockBytes & (readBlockBytes - 1)) !== 0))
    throw RangeError('COG read block budget');
  signal?.throwIfAborted();
  const headSignal = AbortSignal.any([signal, AbortSignal.timeout(30000)].filter(Boolean));
  const head = await fetchPort(url, { method: 'HEAD', redirect: 'error', signal: headSignal });
  if (!head.ok) {
    const error = Error(`COG metadata HTTP ${head.status}`);
    error.status = head.status;
    throw error;
  }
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
  let transferred = 0, requests = 0, cachedBytes = 0, tail = Promise.resolve(), closed = false, failure = null;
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
    await writeImmutableAsset(join(directory, file), bytes);
    manifest.ranges[key] = { file, bytes: length, sha256: hash(bytes) };
    await json(path, manifest);
    return bytes.buffer;
  }
  return {
    get fileSize() { return size; },
    fetch(slices, jobSignal) {
      const task = tail.then(async () => {
        for (const slice of slices) {
          if (!Number.isSafeInteger(slice.length) || slice.length < 1 || slice.length > 10 * 1024 * 1024
            || !Number.isSafeInteger(slice.offset) || slice.offset < 0 || slice.offset + slice.length > size)
            throw RangeError('COG range budget');
        }
        if (closed) throw Error('COG source closed');
        if (failure) throw failure;
        const output = [];
        for (const slice of slices) {
          if (readBlockBytes && !manifest.ranges[`${slice.offset}:${slice.length}`]) {
            // TIFF directory fields often arrive as separate 4-byte reads. Reuse
            // immutable aligned blocks without unbounded full-file acquisition.
            const bytes = new Uint8Array(slice.length);
            for (let copied = 0; copied < slice.length;) {
              const position = slice.offset + copied;
              const offset = Math.floor(position / readBlockBytes) * readBlockBytes;
              const length = Math.min(readBlockBytes, size - offset);
              const block = new Uint8Array(await read({ offset, length }, jobSignal));
              const from = position - offset, count = Math.min(length - from, slice.length - copied);
              bytes.set(block.subarray(from, from + count), copied);
              copied += count;
            }
            output.push(bytes.buffer);
          } else if (slice.length <= TRANSFER_PIECE || manifest.ranges[`${slice.offset}:${slice.length}`]) {
            output.push(await read(slice, jobSignal));
          } else {
            // Persist small transfers; reuse verified legacy pieces without downloading them again.
            const bytes = new Uint8Array(slice.length);
            for (let offset = 0; offset < slice.length;) {
              const legacyLength = Math.min(RANGE_LIMIT, slice.length - offset);
              const length = manifest.ranges[`${slice.offset + offset}:${legacyLength}`]
                ? legacyLength : Math.min(TRANSFER_PIECE, slice.length - offset);
              const piece = await read({ offset: slice.offset + offset,
                length }, jobSignal);
              bytes.set(new Uint8Array(piece), offset);
              offset += length;
            }
            output.push(bytes.buffer);
          }
        }
        return output;
      });
      // GeoTIFF may enqueue several tile reads at once. One failed transfer
      // must not drain minutes of additional network work before close returns.
      tail = task.catch(error => { failure ??= error; });
      return task;
    },
    async close() { await tail; closed = true; },
    stats() { return { sourceBytes: size, etag, transferred, requests, cachedBytes,
      ranges: Object.keys(manifest.ranges).length }; },
  };
}
