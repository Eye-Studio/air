import { createHash } from 'node:crypto';
import { BMNG_PYRAMID } from '../../engine/world/bmng-pyramid-source.mjs';

export const PUBLIC_BMNG_PYRAMID_INDEX_LIMIT = 64 * 1024;
export const PUBLIC_BMNG_PYRAMID_JPEG_LIMIT = 2 * 1024 * 1024;

export const publicBmngPyramidSha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function assertPublicBmngPyramidEntry(value, file, limit) {
  if (!record(value) || value.file !== file || !Number.isSafeInteger(value.bytes)
    || value.bytes <= 0 || value.bytes > limit || !/^[a-f0-9]{64}$/.test(value.sha256)) {
    throw Error(`Public BMNG pyramid entry: ${file}`);
  }
}

/** Trusted HTTPS reader for pinned `BMNG_PYRAMID.root` assets (decoded body bytes/SHA). */
export function createPublicBmngPyramidReader(site, { fetch = globalThis.fetch, timeoutMs = 30000 } = {}) {
  const base = new URL(site);
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw Error('BMNG pyramid verification requires trusted HTTPS without credentials');
  }
  const prefix = new URL(`${BMNG_PYRAMID.root}/`, base);

  async function read(file, expected, limit = PUBLIC_BMNG_PYRAMID_INDEX_LIMIT) {
    assertPublicBmngPyramidEntry({ ...expected, file }, file, limit);
    const controller = new AbortController();
    let reader;
    let response;
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Error(`Public BMNG pyramid timeout: ${file}`));
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const url = new URL(file, prefix);
        response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: controller.signal });
        if (controller.signal.aborted) {
          void response.body?.cancel().catch(() => {});
          controller.signal.throwIfAborted();
        }
        if (!response.ok) throw Error(`Public BMNG pyramid HTTP ${response.status}: ${file}`);
        if (response.redirected || (response.url && response.url !== url.href)) {
          throw Error(`Public BMNG pyramid redirect: ${file}`);
        }
        const declared = response.headers.get('content-length');
        const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
        const identity = !encoding || encoding === 'identity';
        if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) <= 0
          || (identity ? Number(declared) !== expected.bytes : Number(declared) > limit))) {
          throw Error(`Public BMNG pyramid size: ${file}`);
        }
        reader = response.body.getReader();
        const bytes = new Uint8Array(expected.bytes);
        let used = 0;
        let chunks = 0;
        for (;;) {
          controller.signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          if (!(value instanceof Uint8Array) || ++chunks > 16384 || used + value.byteLength > bytes.length) {
            throw Error(`Public BMNG pyramid transfer budget: ${file}`);
          }
          bytes.set(value, used);
          used += value.byteLength;
        }
        if (used !== bytes.length || publicBmngPyramidSha256(bytes) !== expected.sha256) {
          throw Error(`Public BMNG pyramid integrity: ${file}`);
        }
        return bytes;
      })()]);
    } catch (error) {
      controller.abort();
      if (reader) void reader.cancel(error).catch(() => {});
      else if (response?.body) void response.body.cancel(error).catch(() => {});
      throw error;
    } finally {
      clearTimeout(timer);
      reader?.releaseLock();
    }
  }

  const readJson = async (file, expected) => JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(await read(file, expected)),
  );

  return Object.freeze({ prefix, read, readJson, root: BMNG_PYRAMID.root });
}