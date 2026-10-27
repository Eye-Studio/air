const ORIGIN = 'https://data.geo.admin.ch';
const COLLECTION = 'ch.swisstopo.swissimage-dop10';
const ITEMS_PATH = `/api/stac/v1/collections/${COLLECTION}/items`;
const ATTRIBUTION = 'Federal Office of Topography swisstopo';
const PAGE_BYTES = 256 * 1024;
const TOTAL_BYTES = 2 * 1024 * 1024;

function checkAbort(signal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
}

async function abortable(promise, signal) {
  checkAbort(signal);
  if (!signal) return promise;
  let listener;
  const aborted = new Promise((_, reject) => {
    listener = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', listener, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', listener);
  }
}

function validBox(box) {
  return (
    Array.isArray(box) &&
    box.length === 4 &&
    box.every(Number.isFinite) &&
    box[0] >= -180 &&
    box[2] <= 180 &&
    box[1] >= -90 &&
    box[3] <= 90 &&
    box[0] <= box[2] &&
    box[1] <= box[3]
  );
}

function overlaps(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function nextUrl(link, base) {
  if (link.method !== undefined && link.method !== 'GET')
    throw new Error('Unsafe non-GET next link');
  if (typeof link.href !== 'string' || !link.href) throw new Error('Invalid next link');
  const url = new URL(link.href, base);
  if (
    url.origin !== ORIGIN ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    link.href.includes('#') ||
    url.pathname !== ITEMS_PATH ||
    /(?:\\|%2f|%5c|%2e|\/\.\.?\/)/i.test(link.href) ||
    /^https:\/\/[^/]*@/i.test(link.href)
  ) {
    throw new Error('Unsafe next URL');
  }
  return url.href;
}

async function readPage(response, signal, remaining) {
  const length = response.headers?.get('content-length');
  if (
    length !== null &&
    length !== undefined &&
    (!/^\d+$/.test(length) || Number(length) > Math.min(PAGE_BYTES, remaining))
  ) {
    void response.body?.cancel().catch(() => {});
    throw new Error('JSON byte budget exceeded');
  }
  if (!response.body?.getReader) throw new Error('Streaming JSON response required');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > PAGE_BYTES || bytes > remaining) throw new Error('JSON byte budget exceeded');
      chunks.push(value);
    }
    checkAbort(signal);
    const data = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { json: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)), bytes };
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function parseItem(feature, target) {
  const match = /^swissimage-dop10_(\d{4})_(\d{4}-\d{4})$/.exec(feature?.id);
  if (!match || feature.type !== 'Feature' || !validBox(feature.bbox))
    throw new Error('Invalid Swissimage item identity or bbox');
  if (feature.collection !== undefined && feature.collection !== COLLECTION)
    throw new Error('Wrong item collection');
  const properties = feature.properties;
  const datetime = properties?.datetime;
  if (typeof datetime !== 'string' || !Number.isFinite(Date.parse(datetime)))
    throw new Error('Invalid item datetime');
  if (properties['proj:epsg'] !== undefined && properties['proj:epsg'] !== 2056)
    throw new Error('Unsafe item CRS');
  if (!feature.assets || typeof feature.assets !== 'object')
    throw new Error('Missing Swissimage assets');
  const choices = [];
  for (const [name, asset] of Object.entries(feature.assets)) {
    const filename = new RegExp(`^${feature.id}_(0\\.1|2)_2056\\.tif$`).exec(name);
    if (!filename || !asset || typeof asset.href !== 'string')
      throw new Error('Unsafe asset identity/CRS/extension');
    const expected = `${ORIGIN}/${COLLECTION}/${feature.id}/${name}`;
    if (asset.href !== expected) throw new Error('Unsafe asset URL');
    if (
      typeof asset.type !== 'string' ||
      !/^image\/tiff\s*;/i.test(asset.type) ||
      !/\bprofile=cloud-optimized(?:\s*;|\s*$)/i.test(asset.type)
    )
      throw new Error('Asset is not advertised as cloud-optimized TIFF');
    const resolution = Number(filename[1]);
    const gsd = asset.gsd ?? asset['eo:gsd'];
    if (gsd !== undefined && gsd !== resolution)
      throw new Error('Asset gsd disagrees with identity');
    if (asset['proj:epsg'] !== undefined && asset['proj:epsg'] !== 2056)
      throw new Error('Unsafe asset CRS');
    choices.push({ id: feature.id, href: expected, resolution, datetime, bbox: [...feature.bbox] });
  }
  if (!choices.length) throw new Error('Missing usable Swissimage asset');
  choices.sort((a, b) => a.resolution - b.resolution);
  const eligible = choices.filter((choice) => choice.resolution <= target);
  return { cell: match[2], year: Number(match[1]), item: eligible.at(-1) ?? choices[0] };
}

/** Bounded metadata discovery only; never fetches imagery or transforms EPSG:2056. */
export async function discoverSwissimage({
  bounds,
  targetResolutionMeters = 1,
  fetch = globalThis.fetch,
  signal,
} = {}) {
  const box = [bounds?.lonMin, bounds?.latMin, bounds?.lonMax, bounds?.latMax];
  if (!validBox(box)) throw new TypeError('Finite valid geographic bounds required');
  if (!Number.isFinite(targetResolutionMeters) || targetResolutionMeters <= 0)
    throw new TypeError('Positive finite target resolution required');
  checkAbort(signal);
  if (!overlaps(box, [5.8, 45.7, 10.6, 47.9]))
    return { items: [], pages: 0, attribution: ATTRIBUTION };
  if (typeof fetch !== 'function') throw new TypeError('fetch function required');
  // Small STAC pages also bound first-view latency on slow body transfers.
  // Pagination must still complete within the existing request/byte budgets.
  let url = `${ORIGIN}${ITEMS_PATH}?bbox=${box.join(',')}&limit=4`;
  let pages = 0;
  let bytes = 0;
  const visited = new Set();
  // Annual versions of one kilometre cell share a single spatial source slot.
  const cells = new Map();
  while (url) {
    checkAbort(signal);
    if (pages >= 8) throw new Error('Incomplete discovery: 8-page budget exceeded');
    if (visited.has(url)) throw new Error('Incomplete discovery: pagination cycle');
    visited.add(url);
    const response = await abortable(
      fetch(url, {
        method: 'GET',
        redirect: 'error',
        signal,
        credentials: 'omit',
        headers: { Accept: 'application/geo+json, application/json' },
      }),
      signal,
    );
    if (!response?.ok || response.redirected || (response.url && response.url !== url))
      throw new Error('STAC request failed or redirected');
    if (
      !/^application\/(?:geo\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')
    ) {
      void response.body?.cancel().catch(() => {});
      throw new Error('STAC JSON content type required');
    }
    const page = await readPage(response, signal, TOTAL_BYTES - bytes);
    pages++;
    bytes += page.bytes;
    if (
      page.json?.type !== 'FeatureCollection' ||
      !Array.isArray(page.json.features) ||
      (page.json.links !== undefined && !Array.isArray(page.json.links))
    )
      throw new Error('Invalid STAC FeatureCollection');
    for (const feature of page.json.features) {
      const candidate = parseItem(feature, targetResolutionMeters);
      const previous = cells.get(candidate.cell);
      if (!previous && cells.size >= 16)
        throw new Error('Incomplete discovery: 16-source-tile budget exceeded');
      if (!previous || candidate.year > previous.year) cells.set(candidate.cell, candidate);
      else if (
        candidate.year === previous.year &&
        JSON.stringify(candidate.item) !== JSON.stringify(previous.item)
      ) {
        throw new Error('Conflicting duplicate source tile');
      }
    }
    const next = (page.json.links ?? []).filter((link) => link?.rel === 'next');
    if (next.length > 1) throw new Error('Ambiguous next-page links');
    url = next.length ? nextUrl(next[0], url) : null;
  }
  checkAbort(signal);
  const items = [...cells.values()]
    .map((value) => value.item)
    .filter((item) => overlaps(item.bbox, box));
  items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { items, pages, attribution: ATTRIBUTION };
}
