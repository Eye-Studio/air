import jpeg from 'jpeg-js';
import { imageryTileUrl } from '../engine/world/planet-surface-source.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const run = promisify(execFile);
export async function curlImageryFetch(url, { signal } = {}) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.hostname !== 'gibs-a.earthdata.nasa.gov'
    || source.username || source.password || source.port
    || source.pathname !== '/wms/epsg4326/best/wms.cgi') throw Error('Unsupported curl imagery source');
  let stdout;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      ({ stdout } = await run(process.platform === 'win32' ? 'curl.exe' : 'curl',
        ['--disable', '--fail', '--silent', '--show-error', '--connect-timeout', '3', '--max-time', '8', source.href],
        { encoding: 'buffer', maxBuffer: 65536, windowsHide: true, signal }));
      break;
    } catch (error) {
      // A fresh process discards partial stdout; curl --retry can concatenate JPEGs.
      if (attempt || error.code !== 28 || signal?.aborted) throw error;
      await delay(1000, undefined, { signal });
    }
  }
  if (stdout[0] !== 255 || stdout[1] !== 216) throw Error('Curl imagery response is not JPEG');
  return new Response(stdout, { headers: { 'content-type': 'image/jpeg' } });
}

export function planImageryFragments(tile, size = 64) {
  if (!Number.isInteger(size) || size < 32 || size > 128 || 512 % size) {
    throw RangeError('Fragment size must divide512 and be within32..128');
  }
  const source = new URL(imageryTileUrl(tile));
  // Official NASA alias; TLS verification and source layer remain unchanged.
  source.hostname = 'gibs-a.earthdata.nasa.gov';
  const [west, south, east, north] = source.searchParams.get('BBOX').split(',').map(Number);
  const count = 512 / size;
  const parts = [];
  for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) {
    const url = new URL(source);
    url.searchParams.set('WIDTH', String(size)); url.searchParams.set('HEIGHT', String(size));
    const bounds = [west + (east - west) * col / count,
      north - (north - south) * (row + 1) / count,
      west + (east - west) * (col + 1) / count,
      north - (north - south) * row / count];
    url.searchParams.set('BBOX', bounds.join(','));
    parts.push(Object.freeze({ x: col * size, y: row * size, size,
      bounds: Object.freeze(bounds), url: url.href }));
  }
  return Object.freeze(parts);
}

export async function downloadImageryFragments(tile, { size = 64, fetch: fetchPort = globalThis.fetch,
  onProgress = () => {} } = {}) {
  const plan = planImageryFragments(tile, size);
  const rgba = new Uint8Array(512 * 512 * 4);
  for (let i = 0; i < plan.length; i++) {
    const part = plan[i];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(Error('Imagery fragment deadline')), 20000);
    let reader;
    try {
      const response = await fetchPort(part.url, { signal: controller.signal, credentials: 'omit' });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
        throw Error(`Imagery fragment HTTP ${response.status}`);
      }
      if (Number(response.headers.get('content-length')) > 65536) throw Error('Imagery fragment byte budget');
      reader = response.body.getReader();
      const chunks = []; let used = 0;
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        used += value.length;
        if (used > 65536 || chunks.length >= 128) throw Error('Imagery fragment byte budget');
        chunks.push(value);
      }
      const image = jpeg.decode(Buffer.concat(chunks), { useTArray: true,
        maxResolutionInMP: 1, maxMemoryUsageInMB: 16 });
      if (image.width !== size || image.height !== size) throw Error('Imagery fragment dimensions');
      for (let row = 0; row < size; row++) {
        rgba.set(image.data.subarray(row * size * 4, (row + 1) * size * 4),
          ((part.y + row) * 512 + part.x) * 4);
      }
      onProgress(i + 1, plan.length);
    } catch (error) {
      await reader?.cancel(error).catch(() => {}); throw error;
    } finally { reader?.releaseLock(); clearTimeout(timer); }
  }
  return jpeg.encode({ data: rgba, width: 512, height: 512 }, 95).data;
}
