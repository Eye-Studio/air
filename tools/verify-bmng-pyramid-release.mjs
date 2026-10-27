import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import { assertBmngJpegHeader } from './bmng-release-pack.mjs';

const INDEX_LIMIT = 64 * 1024;
const JPEG_LIMIT = 2 * 1024 * 1024;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function entry(value, file, limit) {
  if (!record(value) || value.file !== file || !Number.isSafeInteger(value.bytes)
    || value.bytes <= 0 || value.bytes > limit || !/^[a-f0-9]{64}$/.test(value.sha256)) {
    throw Error(`Public BMNG pyramid entry: ${file}`);
  }
}
function coverage(value, count, label) {
  if (!record(value) || Object.keys(value).length !== count) throw Error(`Public BMNG pyramid coverage: ${label}`);
}

/** Bounded release probe, not a full-pack download or rendering acceptance test. */
export async function verifyPublicBmngPyramidRelease(site, { fetch = globalThis.fetch } = {}) {
  const base = new URL(site);
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw Error('BMNG pyramid verification requires trusted HTTPS without credentials');
  }
  const prefix = new URL(`${BMNG_PYRAMID.root}/`, base);
  async function read(file, expected, limit = INDEX_LIMIT) {
    entry({ ...expected, file }, file, limit);
    const controller = new AbortController();
    let reader, response, timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Error(`Public BMNG pyramid timeout: ${file}`));
      }, 30000);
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
        // Fetch decodes gzip/br/deflate, while Content-Length describes wire bytes.
        const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
        const identity = !encoding || encoding === 'identity';
        if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) <= 0
          || (identity ? Number(declared) !== expected.bytes : Number(declared) > limit))) {
          throw Error(`Public BMNG pyramid size: ${file}`);
        }
        reader = response.body.getReader();
        const bytes = new Uint8Array(expected.bytes);
        let used = 0, chunks = 0;
        for (;;) {
          controller.signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          if (!(value instanceof Uint8Array) || ++chunks > 16384 || used + value.byteLength > bytes.length) {
            throw Error(`Public BMNG pyramid transfer budget: ${file}`);
          }
          bytes.set(value, used); used += value.byteLength;
        }
        if (used !== bytes.length || sha(bytes) !== expected.sha256) {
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
  const json = async (file, expected) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await read(file, expected)));
  const manifest = await json('manifest.json', BMNG_PYRAMID);
  const source = manifest.source;
  if (manifest.version !== 3 || manifest.status !== 'complete' || manifest.recipe !== BMNG_PYRAMID.recipe
    || manifest.baseManifestSha256 !== BMNG_PACK.sha256 || manifest.sourceSha256 !== BMNG_PACK.sourceSha256
    || manifest.minZoom !== 1 || manifest.maxZoom !== 7 || manifest.tileSize !== 512
    || !record(source) || source.id !== 'nasa-bmng-200408' || source.month !== '2004-08'
    || source.sourceResolutionMeters !== 500 || source.sourceSpacingArcseconds !== 15
    || source.attribution !== 'NASA Earth Observatory Blue Marble Next Generation'
    || source.sourcePage !== 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/') {
    throw Error('Public BMNG pyramid incomplete manifest');
  }
  coverage(manifest.levels, 7, 'levels');
  const levels = new Map();
  for (let z = 1; z <= 7; z++) {
    const file = `levels/${z}.json`, expected = manifest.levels[z];
    entry(expected, file, INDEX_LIMIT);
    const level = await json(file, expected), rows = 2 ** z;
    if (level.version !== 1 || level.zoom !== z) throw Error(`Public BMNG pyramid level: ${z}`);
    coverage(level.columns, rows * 2, `level ${z}`);
    for (let x = 0; x < rows * 2; x++) entry(level.columns[`${z}/${x}`], `columns/${z}/${x}.json`, INDEX_LIMIT);
    levels.set(z, level);
  }
  const probes = Array.from({ length: 7 }, (_, i) => {
    const z = i + 1, rows = 2 ** z;
    return [z, z % 2 ? 0 : rows * 2 - 1, z % 2 ? 0 : rows - 1];
  });
  probes.push([7, 189, 44], [7, 248, 96]);
  const columns = new Map(), samples = [];
  for (const [z, x, y] of probes) {
    const key = `${z}/${x}`, colFile = `columns/${key}.json`;
    if (!columns.has(key)) {
      const column = await json(colFile, levels.get(z).columns[key]);
      if (column.version !== 1) throw Error(`Public BMNG pyramid column: ${key}`);
      coverage(column.tiles, 2 ** z, `column ${key}`);
      for (let row = 0; row < 2 ** z; row++) {
        entry(column.tiles[`imagery/${key}/${row}`], `${key}/${row}.jpg`, JPEG_LIMIT);
      }
      columns.set(key, column);
    }
    const file = `${key}/${y}.jpg`, expected = columns.get(key).tiles[`imagery/${key}/${y}`];
    const bytes = await read(file, expected, JPEG_LIMIT);
    assertBmngJpegHeader(bytes);
    samples.push({ zoom: z, x, y, file, bytes: expected.bytes, sha256: expected.sha256 });
  }
  return { status: 'PASS', manifestSha256: BMNG_PYRAMID.sha256, samples,
    scope: 'Pinned v3 root, all seven level indexes, sampled column indexes and nine geographic JPEG samples; not exhaustive global HTTP verification or GPU/FPS proof' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Expected public HTTPS site URL');
  console.log(JSON.stringify(await verifyPublicBmngPyramidRelease(process.argv[2]), null, 2));
}
