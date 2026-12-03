import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import { assertBmngJpegHeader } from './bmng-release-pack.mjs';
import {
  PUBLIC_BMNG_PYRAMID_INDEX_LIMIT,
  PUBLIC_BMNG_PYRAMID_JPEG_LIMIT,
  assertPublicBmngPyramidEntry,
  createPublicBmngPyramidReader,
} from './helpers/public-bmng-pyramid-http.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function coverage(value, count, label) {
  if (!record(value) || Object.keys(value).length !== count) throw Error(`Public BMNG pyramid coverage: ${label}`);
}

/** Bounded release probe, not a full-pack download or rendering acceptance test. */
export async function verifyPublicBmngPyramidRelease(site, { fetch = globalThis.fetch } = {}) {
  const { read, readJson } = createPublicBmngPyramidReader(site, { fetch });
  const manifest = await readJson('manifest.json', BMNG_PYRAMID);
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
    const file = `levels/${z}.json`;
    const expected = manifest.levels[z];
    assertPublicBmngPyramidEntry(expected, file, PUBLIC_BMNG_PYRAMID_INDEX_LIMIT);
    const level = await readJson(file, expected);
    const rows = 2 ** z;
    if (level.version !== 1 || level.zoom !== z) throw Error(`Public BMNG pyramid level: ${z}`);
    coverage(level.columns, rows * 2, `level ${z}`);
    for (let x = 0; x < rows * 2; x++) {
      assertPublicBmngPyramidEntry(level.columns[`${z}/${x}`], `columns/${z}/${x}.json`, PUBLIC_BMNG_PYRAMID_INDEX_LIMIT);
    }
    levels.set(z, level);
  }
  const probes = Array.from({ length: 7 }, (_, i) => {
    const z = i + 1;
    const rows = 2 ** z;
    return [z, z % 2 ? 0 : rows * 2 - 1, z % 2 ? 0 : rows - 1];
  });
  probes.push([7, 189, 44], [7, 248, 96]);
  const columns = new Map();
  const samples = [];
  for (const [z, x, y] of probes) {
    const key = `${z}/${x}`;
    const colFile = `columns/${key}.json`;
    if (!columns.has(key)) {
      const column = await readJson(colFile, levels.get(z).columns[key]);
      if (column.version !== 1) throw Error(`Public BMNG pyramid column: ${key}`);
      coverage(column.tiles, 2 ** z, `column ${key}`);
      for (let row = 0; row < 2 ** z; row++) {
        assertPublicBmngPyramidEntry(column.tiles[`imagery/${key}/${row}`], `${key}/${row}.jpg`, PUBLIC_BMNG_PYRAMID_JPEG_LIMIT);
      }
      columns.set(key, column);
    }
    const file = `${key}/${y}.jpg`;
    const expected = columns.get(key).tiles[`imagery/${key}/${y}`];
    const bytes = await read(file, expected, PUBLIC_BMNG_PYRAMID_JPEG_LIMIT);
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