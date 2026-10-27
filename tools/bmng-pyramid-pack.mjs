import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID, BMNG_PYRAMID_RECIPE } from '../engine/world/bmng-pyramid-source.mjs';
import { assertBmngJpegHeader } from './bmng-release-pack.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function includeBmngPyramidReleaseAsset(relativePath) {
  const path = relativePath.replaceAll('\\', '/'), root = 'assets/world/imagery/nasa-bmng-august/tiles-lod';
  if (path === root) return true;
  if (!path.startsWith(root + '/')) return false;
  const suffix = path.slice(root.length + 1);
  if (['manifest.json', 'base-manifest.json', 'levels', 'columns'].includes(suffix)) return true;
  if (/^levels\/[1-7]\.json$/.test(suffix) || /^columns\/[1-7]$/.test(suffix) || /^[1-7]$/.test(suffix)) return true;
  const column = /^columns\/([1-7])\/(0|[1-9]\d*)\.json$/.exec(suffix);
  if (column) return Number(column[2]) < 2 ** (Number(column[1]) + 1);
  const tile = /^([1-7])\/(0|[1-9]\d*)(?:\/(0|[1-9]\d*)\.jpg)?$/.exec(suffix);
  return !!tile && Number(tile[2]) < 2 ** (Number(tile[1]) + 1)
    && (tile[3] === undefined || Number(tile[3]) < 2 ** Number(tile[1]));
}
function assertEntry(entry, file, limit) {
  if (entry?.file !== file || !Number.isInteger(entry.bytes) || entry.bytes <= 0 || entry.bytes > limit
    || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error(`Invalid pyramid entry ${file}`);
}
async function read(root, file, limit, expected) {
  const size = (await stat(join(root, file))).size;
  if (size <= 0 || size > limit || (expected && size !== expected.bytes)) throw Error(`Pyramid byte budget ${file}`);
  const bytes = await readFile(join(root, file));
  if (bytes.length !== size || (expected && hash(bytes) !== expected.sha256)) throw Error(`Pyramid SHA ${file}`);
  return bytes;
}

export async function verifyBmngPyramidPack(root) {
  root = resolve(root);
  const bytes = await read(root, 'manifest.json', 65536), manifest = JSON.parse(bytes);
  if (manifest.version !== 3 || manifest.status !== 'complete' || manifest.recipe !== BMNG_PYRAMID_RECIPE
    || manifest.baseManifestSha256 !== BMNG_PACK.sha256 || manifest.sourceSha256 !== BMNG_PACK.sourceSha256
    || manifest.minZoom !== 1 || manifest.maxZoom !== 7 || manifest.tileSize !== 512
    || Object.keys(manifest.levels || {}).length !== 7) throw Error('Incomplete pyramid manifest');
  if (bytes.length !== BMNG_PYRAMID.bytes || hash(bytes) !== BMNG_PYRAMID.sha256) throw Error('Pyramid pinned root identity');
  const base = JSON.parse(await read(root, 'base-manifest.json', 65536, BMNG_PACK));
  let files = 0, totalBytes = 0;
  for (let z = 1; z <= 7; z++) {
    const levelFile = `levels/${z}.json`, levelEntry = manifest.levels[z];
    assertEntry(levelEntry, levelFile, 65536);
    const level = JSON.parse(await read(root, levelFile, 65536, levelEntry));
    const count = 2 ** z;
    if (level.version !== 1 || level.zoom !== z || Object.keys(level.columns || {}).length !== count * 2) throw Error(`Pyramid level coverage ${z}`);
    for (let x = 0; x < count * 2; x++) {
      const colFile = `columns/${z}/${x}.json`, colEntry = level.columns[`${z}/${x}`];
      assertEntry(colEntry, colFile, 65536);
      if (z === 7) {
        const expected = base.columns[`7/${x}`];
        if (colEntry.bytes !== expected.bytes || colEntry.sha256 !== expected.sha256) throw Error('Pyramid z7 source provenance');
      }
      const column = JSON.parse(await read(root, colFile, 65536, colEntry));
      if (column.version !== 1 || Object.keys(column.tiles || {}).length !== count) throw Error(`Pyramid column coverage ${z}/${x}`);
      for (let y = 0; y < count; y++) {
        const file = `${z}/${x}/${y}.jpg`, entry = column.tiles[`imagery/${z}/${x}/${y}`];
        assertEntry(entry, file, 2 * 1024 * 1024);
        const bytes = await read(root, file, 2 * 1024 * 1024, entry);
        assertBmngJpegHeader(bytes); files++; totalBytes += bytes.length;
      }
    }
  }
  if (files !== 43688) throw Error('Pyramid total coverage');
  return { files, totalBytes, bytes: bytes.length, sha256: hash(bytes) };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  console.log(JSON.stringify(await verifyBmngPyramidPack(process.argv[2] || 'assets/world/imagery/nasa-bmng-august/tiles-lod')));
}
