const CACHE_NAME = 'air-static-bytes-v1';
const RAW_LENGTH = 'x-air-raw-content-length';
const STORED_AT = 'x-air-static-stored-at';
const optionalCaches = () => {
  try { return globalThis.caches; } catch { return undefined; }
};

/** Optional persistent decoded bytes. Every cache hit is conditionally revalidated;
 * network failures reject, never serve stale data. No global fetch/cache changes.
 */
export function createStaticByteLoader({
  fetch = globalThis.fetch, cacheStorage = optionalCaches(),
  baseURL = globalThis.location?.href,
  maxEntryBytes = 64 * 1024 * 1024, maxTotalBytes = 128 * 1024 * 1024, maxEntries = 24,
} = {}) {
  if (typeof fetch !== 'function') throw new TypeError('A fetch function is required');
  for (const limit of [maxEntryBytes, maxTotalBytes, maxEntries]) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Nonnegative integer cache limits required');
  }
  let base;
  try { base = new URL(baseURL); } catch { /* No trusted origin: plain fetch only. */ }
  const eligible = url => base && ['http:', 'https:'].includes(url.protocol)
    && url.origin === base.origin && !url.username && !url.password
    && url.pathname.startsWith('/assets/') && !/%2f|%5c/i.test(url.pathname);
  // Serialize mutations across loads from this loader, including eviction.
  let mutations = Promise.resolve();
  const mutate = operation => {
    const result = mutations.then(operation).catch(() => {});
    mutations = result;
    return result;
  };
  async function trim(cache) {
    const entries = [];
    for (const key of await cache.keys()) {
      const response = await cache.match(key);
      const length = response?.headers.get('content-length');
      const bytes = length === null || length === undefined ? NaN : Number(length);
      const time = Number(response?.headers.get(STORED_AT));
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxEntryBytes || bytes > maxTotalBytes
        || !Number.isFinite(time) || !response?.headers.has(STORED_AT)) {
        await cache.delete(key);
      } else entries.push({key, bytes, time});
    }
    entries.sort((a, b) => a.time - b.time);
    let total = entries.reduce((sum, e) => sum + e.bytes, 0), count = entries.length;
    for (const entry of entries) {
      if (count <= maxEntries && total <= maxTotalBytes) break;
      await cache.delete(entry.key);count--;total -= entry.bytes;
    }
  }
  async function load(url,{headers:requestHeaders,credentials,signal}={}) {
    signal?.throwIfAborted();
    let resolved;
    try { resolved = new URL(url, base);resolved.hash = ''; } catch { /* Let fetch report invalid URLs. */ }
    const target = resolved?.href ?? url;
    const customHeaders=new Headers(requestHeaders);
    const variant=[...customHeaders].length>0 || credentials!==undefined&&credentials!=='same-origin';
    if (variant || !resolved || !eligible(resolved) || !maxEntries || !maxEntryBytes || !maxTotalBytes || !cacheStorage) {
      const response = variant?await fetch(target,{headers:customHeaders,credentials,...(signal?{signal}:{})})
        :signal?await fetch(target,{signal}):await fetch(target);
      if (!response.ok) throw new Error(`Static byte request failed: ${response.status}`);
      const result=await response.arrayBuffer();signal?.throwIfAborted();return result;
    }
    let cache, cached, bytes;
    try {
      cache = await cacheStorage.open(CACHE_NAME);
      await mutate(() => trim(cache));
      cached = await cache.match(target);
      if (cached) {
        bytes = await cached.arrayBuffer();
        if (cached.status !== 200 || bytes.byteLength > maxEntryBytes || bytes.byteLength > maxTotalBytes
          || cached.headers.has('content-encoding') || Number(cached.headers.get('content-length')) !== bytes.byteLength) {
          cached = undefined;bytes = undefined;
          await mutate(() => cache.delete(target));
        }
      }
    } catch { cache = undefined;cached = undefined;bytes = undefined; }
    signal?.throwIfAborted();
    const headers = new Headers();
    if (cached?.headers.get('etag')) headers.set('If-None-Match', cached.headers.get('etag'));
    if (cached?.headers.get('last-modified')) headers.set('If-Modified-Since', cached.headers.get('last-modified'));
    // A manual validator must return its304 directly, not merge an unrelated
    // browser HTTP-cache body. Cold loads can still reuse the normal HTTP cache.
    const response = await fetch(target, {headers, cache: cached ? 'no-store' : 'default',...(signal?{signal}:{})});
    signal?.throwIfAborted();
    if (response.status === 304 && cached && (headers.has('If-None-Match') || headers.has('If-Modified-Since'))) return bytes;
    if (!response.ok) throw new Error(`Static byte request failed: ${response.status}`);
    const result = await response.arrayBuffer();
    signal?.throwIfAborted();
    let finalURL;
    try { finalURL = new URL(response.url || target); } catch { /* Uncacheable response URL. */ }
    if (cache) await mutate(async () => {
      if(signal?.aborted)return;
      // Remove superseded bytes even when the replacement is too large to cache.
      await cache.delete(target);
      const policy = response.headers.get('cache-control') || '';
      if (response.status === 200 && finalURL && eligible(finalURL) && !/\bno-store\b/i.test(policy)
        && result.byteLength <= maxEntryBytes && result.byteLength <= maxTotalBytes) {
        const storedHeaders = new Headers(response.headers);
        const rawLength = storedHeaders.get('content-length');
        storedHeaders.delete('content-encoding');storedHeaders.delete('transfer-encoding');
        storedHeaders.delete(RAW_LENGTH);
        if (rawLength !== null) storedHeaders.set(RAW_LENGTH, rawLength);
        storedHeaders.set('content-length', String(result.byteLength));
        storedHeaders.set(STORED_AT, String(Date.now()));
        await cache.put(target, new Response(result, {status: 200, headers: storedHeaders}));
      }
      await trim(cache);
    });
    signal?.throwIfAborted();
    return result;
  }
  return {load};
}
