import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GeoTIFF } from 'geotiff';
import { openVerifiedCogSource } from './verified-cog-source.mjs';
import { createSwissimageFetch } from './swissimage-fetch.mjs';

/** Bounded diagnostic of a real pinned COG crop, without discovery or publication. */
export async function probeCogRaster({ directory, overview, window, deadlineMs = 20000,
  report = event => console.log(JSON.stringify(event)) } = {}) {
  if (!Number.isInteger(overview) || overview < 0 || overview > 8
    || !Array.isArray(window) || window.length !== 4 || !window.every(Number.isSafeInteger)
    || window[0] < 0 || window[1] < 0 || window[2] <= window[0] || window[3] <= window[1]
    || (window[2] - window[0]) * (window[3] - window[1]) > 1200000
    || !Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 60000) throw RangeError('COG probe limits');
  directory = resolve(directory);
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  const url = new URL(manifest.url);
  if (url.origin !== 'https://data.geo.admin.ch' || !url.pathname.startsWith('/ch.swisstopo.swissimage-dop10/'))
    throw Error('Probe requires a pinned official Swiss COG');
  const start = performance.now(), signal = AbortSignal.timeout(deadlineMs);
  const emit = event => report({ ...event, elapsedMs: performance.now() - start });
  let requestId = 0, logicalId = 0;
  const tracedFetch = createSwissimageFetch({ fetchPort: async (url, options) => {
    const id = ++requestId;
    emit({ phase: 'http-start', id, method: options.method ?? 'GET', range: new Headers(options.headers).get('range') });
    const response = await fetch(url, options);
    emit({ phase: 'http-headers', id, status: response.status, length: response.headers.get('content-length') });
    if (!response.body) return response;
    const reader = response.body.getReader(); let bytes = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const item = await reader.read();
          if (item.done) { emit({ phase: 'http-complete', id, bytes }); controller.close(); }
          else { bytes += item.value.byteLength; emit({ phase: 'http-data', id, bytes }); controller.enqueue(item.value); }
        } catch (error) { emit({ phase: 'http-error', id, bytes, error: error.name }); controller.error(error); }
      },
      cancel(reason) { emit({ phase: 'http-cancel', id, bytes }); return reader.cancel(reason); },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  } });
  const source = await openVerifiedCogSource({ url: manifest.url, directory, signal,
    fetch: tracedFetch, readBlockBytes: 8192, maxRequests: 16, maxBytes: 1024 * 1024 });
  const observed = {
    get fileSize() { return source.fileSize; },
    async fetch(slices, jobSignal) {
      const id = ++logicalId;
      emit({ phase: 'range-start', id, slices });
      const values = await source.fetch(slices, jobSignal);
      emit({ phase: 'range-complete', id, bytes: values.reduce((sum, value) => sum + value.byteLength, 0) });
      return values;
    },
  };
  try {
    const tiff = await GeoTIFF.fromSource(observed, { cache: true }, signal);
    const image = await tiff.getImage(overview);
    if (window[2] > image.getWidth() || window[3] > image.getHeight()) throw RangeError('Probe crop outside raster');
    emit({ phase: 'raster-start', width: image.getWidth(), height: image.getHeight(), window });
    const raster = await image.readRGB({ window, interleave: true, signal });
    emit({ phase: 'raster-complete', bytes: raster.byteLength, ...source.stats() });
    return raster;
  } catch (error) { emit({ phase: 'failed', error: error.name, message: error.message }); throw error; }
  finally { await source.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, level, ...crop] = process.argv.slice(2);
  await probeCogRaster({ directory, overview: Number(level), window: crop.map(Number) });
}
