import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, writeFile, rename, link, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fromFile } from 'geotiff';

export const BMNG_PAGE = 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/';
const PREFIX = 'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/august/';
export const BMNG_IDS = Object.freeze(['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2']);
const MAX_FILE = 1500 * 1024 * 1024;
const digest = async path => {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
};

export function validateBmngGeometry(image, id) {
  if (!BMNG_IDS.includes(id)) throw Error('BMNG tile ID');
  const column = id.charCodeAt(0) - 65, row = Number(id[1]) - 1;
  const origin = image.getOrigin(), spacing = image.getResolution(), keys = image.getGeoKeys();
  const directory = image.getFileDirectory();
  const get = key => directory.getValue(key);
  const bits = Array.from(get('BitsPerSample') || []);
  const formats = Array.from(get('SampleFormat') || [1, 1, 1]);
  if (image.getWidth() !== 21600 || image.getHeight() !== 21600
    || keys.GeographicTypeGeoKey !== 4326 || keys.GTRasterTypeGeoKey !== 1
    || get('SamplesPerPixel') !== 3 || get('PhotometricInterpretation') !== 2
    || bits.length !== 3 || bits.some(value => value !== 8)
    || formats.length !== 3 || formats.some(value => value !== 1)
    || Math.abs(origin[0] - (-180 + column * 90)) > 1e-6
    || Math.abs(origin[1] - (90 - row * 90)) > 1e-6
    || Math.abs(spacing[0] - 1 / 240) > 1e-12 || Math.abs(spacing[1] + 1 / 240) > 1e-12) {
    throw Error(`BMNG ${id} geometry/encoding mismatch`);
  }
  return { width: 21600, height: 21600, horizontalCrs: 4326, registration: 'pixel-area',
    samples: 3, bits: 8, bounds: { west: -180 + column * 90, east: -90 + column * 90,
      north: 90 - row * 90, south: row ? -90 : 0 }, spacingDegrees: 1 / 240,
    compression: get('Compression') ?? null, rowsPerStrip: get('RowsPerStrip') ?? null };
}

async function geometry(path, id) {
  const tiff = await fromFile(path);
  try { return validateBmngGeometry(await tiff.getImage(), id); }
  finally { await tiff.close(); }
}

export async function acquireBmngGlobal({ root, fetch = globalThis.fetch, onProgress = console.log }) {
  root = resolve(root); await mkdir(join(root, 'source'), { recursive: true });
  const pageResponse = await fetch(BMNG_PAGE, { signal: AbortSignal.timeout(30000) });
  if (!pageResponse.ok) throw Error(`BMNG source page HTTP ${pageResponse.status}`);
  const pageReader = pageResponse.body.getReader(), pageBytes = new Uint8Array(2 * 1024 * 1024);
  let pageSize = 0;
  try {
    for (;;) {
      const { done, value } = await pageReader.read(); if (done) break;
      if (pageSize + value.length > pageBytes.length) throw Error('BMNG source page budget');
      pageBytes.set(value, pageSize); pageSize += value.length;
    }
  } catch (error) { await pageReader.cancel(error).catch(() => {}); throw error; }
  finally { pageReader.releaseLock(); }
  const page = new TextDecoder().decode(pageBytes.subarray(0, pageSize));
  const manifestPath = join(root, 'source-manifest.json');
  let previous = { tiles: {} };
  try { previous = JSON.parse(await readFile(manifestPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous.version != null && (previous.version !== 1 || previous.month !== '2004-08'
    || previous.sourcePage !== BMNG_PAGE || Object.keys(previous.tiles || {}).some(id => !BMNG_IDS.includes(id)))) {
    throw Error('BMNG existing source manifest mismatch');
  }
  const manifest = { version: 1, month: '2004-08', sourcePage: BMNG_PAGE,
    provider: 'NASA Earth Observatory Blue Marble Next Generation',
    sourceSpacingArcseconds: 15, sourceResolutionMetersApprox: 500,
    coverage: 'global EPSG:4326 including poles', status: 'partial', tiles: { ...previous.tiles } };
  let checkpoint = Promise.resolve();
  function save() {
    const snapshot = JSON.stringify({ ...manifest,
      tiles: Object.fromEntries(Object.entries(manifest.tiles).sort(([a], [b]) => a.localeCompare(b))) }, null, 2) + '\n';
    checkpoint = checkpoint.then(async () => {
      await writeFile(manifestPath + '.tmp', snapshot);
      await rename(manifestPath + '.tmp', manifestPath);
    });
    return checkpoint;
  }
  const queue = BMNG_IDS.slice(), failures = [];
  async function worker() {
    while (queue.length) {
      const id = queue.shift(), file = `world.200408.3x21600x21600.${id}_geo.tif`;
      const url = PREFIX + file, path = join(root, 'source', file);
      let partial, output, reader, response;
      try {
        if (!page.includes(url)) throw Error(`BMNG ${id} URL not present on official source page`);
        const old = previous.tiles[id];
        try {
          const info = await stat(path);
          if (old?.file !== `source/${file}` || old.url !== url || info.size !== old.bytes
            || await digest(path) !== old.sha256) throw Error(`BMNG ${id} existing file is unverified; preserving it`);
          await geometry(path, id); onProgress(`${id}: verified permanent source reused`); continue;
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        const signal = AbortSignal.timeout(15 * 60 * 1000);
        const headers = { 'accept-encoding': 'identity' };
        const head = await fetch(url, { method: 'HEAD', signal, redirect: 'error', headers });
        const expected = Number(head.headers.get('content-length'));
        if (!head.ok || !Number.isSafeInteger(expected) || expected <= 0 || expected > MAX_FILE) throw Error(`BMNG ${id} source size budget`);
        response = await fetch(url, { signal, redirect: 'error', headers });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/tiff')) throw Error(`BMNG ${id} HTTP/type ${response.status}`);
        const declared = response.headers.get('content-length');
        if (declared !== null && Number(declared) !== expected
          || head.headers.get('etag') && head.headers.get('etag') !== response.headers.get('etag')) throw Error(`BMNG ${id} source changed during transfer`);
        partial = path + `.${randomUUID()}.part`; output = await open(partial, 'wx');
        reader = response.body.getReader(); const hash = createHash('sha256'); let used = 0, announced = 0;
        onProgress(`${id}: downloading ${expected} bytes to permanent assets`);
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          signal.throwIfAborted(); used += value.length;
          if (used > expected) throw Error(`BMNG ${id} source overflow`);
          hash.update(value); await output.writeFile(value);
          if (used - announced >= 64 * 1024 * 1024) { announced = used; onProgress(`${id}: ${used}/${expected} bytes`); }
        }
        if (used !== expected) throw Error(`BMNG ${id} source truncated`);
        await output.close(); output = null;
        const metadata = await geometry(partial, id);
        const sha256 = hash.digest('hex');
        await link(partial, path);
        manifest.tiles[id] = { file: `source/${file}`, url, bytes: used, sha256,
          etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified'), ...metadata };
        await save(); onProgress(`${id}: READY ${sha256}`);
      } catch (error) {
        await reader?.cancel(error).catch(() => {});
        if (!reader) await response?.body?.cancel(error).catch(() => {});
        failures.push(`${id}: ${error.message}`);
        onProgress(`${id}: FAILED ${error.message}`);
      } finally { reader?.releaseLock(); await output?.close(); if (partial) await rm(partial, { force: true }); }
    }
  }
  await save(); await Promise.all([worker(), worker()]); await checkpoint;
  manifest.status = BMNG_IDS.every(id => manifest.tiles[id]) && !failures.length ? 'complete' : 'partial';
  await save();
  if (failures.length) throw new AggregateError(failures.map(text => Error(text)), 'Global BMNG acquisition incomplete; verified assets retained');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const root = process.argv.find(value => value.startsWith('--root='))?.slice(7)
    || 'assets/world/imagery/nasa-bmng-august';
  const manifest = await acquireBmngGlobal({ root });
  console.log(JSON.stringify({ status: manifest.status, files: Object.keys(manifest.tiles).length }));
}
