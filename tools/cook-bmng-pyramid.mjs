import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, link, stat, readdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID_RECIPE } from '../engine/world/bmng-pyramid-source.mjs';
import { verifyBmngReleasePack } from './bmng-release-pack.mjs';
import { downsampleBmngChildren } from './bmng-downsample.mjs';

export const PYRAMID_RECIPE = BMNG_PYRAMID_RECIPE;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const key = (z, x, y) => `imagery/${z}/${x}/${y}`;
const rowCount = z => 2 ** z;

async function writeAtomic(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path + '.tmp', bytes); await rename(path + '.tmp', path);
}
async function json(path, value) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n');
  await writeAtomic(path, bytes);
  return { bytes: bytes.length, sha256: hash(bytes) };
}
async function verifyFile(path, entry) {
  if ((await stat(path)).size !== entry.bytes) throw Error('Pyramid tile byte mismatch');
  // A cooked tile is bounded by the pinned base/row entry (<=2MiB).
  if (entry.bytes > 2 * 1024 * 1024 || !Number.isInteger(entry.bytes) || entry.bytes <= 0) throw Error('Pyramid tile budget');
  const bytes = await readFile(path);
  if (hash(bytes) !== entry.sha256) throw Error('Pyramid tile SHA mismatch');
  return bytes;
}

export async function beginBmngPyramid(output) {
  await mkdir(output, { recursive: true });
  let existing;
  try { existing = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing && (existing.version !== 3 || existing.recipe !== PYRAMID_RECIPE
    || existing.baseManifestSha256 !== BMNG_PACK.sha256)) throw Error('Foreign pyramid generation preserved');
  if (!existing && (await readdir(output)).length) throw Error('Unknown pyramid files preserved');
  if (existing?.status === 'complete') return;
  await json(join(output, 'manifest.json'), { version: 3, status: 'partial', recipe: PYRAMID_RECIPE,
    baseManifestSha256: BMNG_PACK.sha256 });
}

export async function cookBmngPyramid(root, { onProgress = console.log } = {}) {
  root = resolve(root);
  const base = join(root, 'tiles'), output = join(root, 'tiles-lod');
  await verifyBmngReleasePack(base);
  await beginBmngPyramid(output);
  const baseBytes = await readFile(join(base, 'manifest.json'));
  const baseManifest = JSON.parse(baseBytes);
  await writeAtomic(join(output, 'base-manifest.json'), baseBytes);
  const levels = {}, baseColumns = {};
  let files = 0, totalBytes = 0;
  // Immutable z7 bytes are hard-linked, not recopied or re-encoded.
  for (let x = 0; x < 256; x++) {
    const entry = baseManifest.columns[`7/${x}`];
    const bytes = await readFile(join(base, entry.file));
    const column = JSON.parse(bytes);
    for (let y = 0; y < 128; y++) {
      const tile = column.tiles[key(7, x, y)], target = join(output, tile.file);
      await mkdir(dirname(target), { recursive: true });
      try { await link(join(base, tile.file), target); }
      catch (error) { if (error.code !== 'EEXIST') throw error; await verifyFile(target, tile); }
      files++; totalBytes += tile.bytes;
    }
    await writeAtomic(join(output, entry.file), bytes);
    baseColumns[`7/${x}`] = entry;
  }
  levels['7'] = { file: 'levels/7.json', ...await json(join(output, 'levels/7.json'), { version: 1, zoom: 7, columns: baseColumns }) };
  onProgress(`BMNG pyramid z7: verified/hard-linked32768`);

  for (let z = 6; z >= 1; z--) {
    const count = rowCount(z), columns = Array.from({ length: count * 2 }, () => ({}));
    for (let y = 0; y < count; y++) {
      const checkpoint = join(output, `rows/${z}/${y}.json`);
      let saved;
      try { saved = JSON.parse(await readFile(checkpoint)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (saved && (saved.recipe !== PYRAMID_RECIPE || saved.baseManifestSha256 !== BMNG_PACK.sha256)) throw Error('Pyramid checkpoint generation mismatch');
      let reusable = !!saved && Object.keys(saved.tiles || {}).length === count * 2;
      if (reusable) for (let x = 0; x < count * 2; x++) {
        const entry = saved.tiles[key(z, x, y)];
        try {
          if (entry?.file !== `${z}/${x}/${y}.jpg`) { reusable = false; break; }
          await verifyFile(join(output, entry.file), entry);
        } catch (error) { if (error.code !== 'ENOENT' && !/Pyramid tile/.test(error.message)) throw error; reusable = false; break; }
      }
      const entries = {};
      for (let x = 0; x < count * 2; x++) {
        let entry = reusable ? saved.tiles[key(z, x, y)] : null;
        if (!entry) {
          const children = {}, names = ['north-west', 'north-east', 'south-west', 'south-east'];
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            const bytes = await readFile(join(output, `${z + 1}/${2 * x + dx}/${2 * y + dy}.jpg`));
            children[names[dy * 2 + dx]] = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 1, maxMemoryUsageInMB: 32 });
          }
          const rgba = downsampleBmngChildren(children);
          const bytes = jpeg.encode({ data: rgba, width: 512, height: 512 }, 90).data;
          const file = `${z}/${x}/${y}.jpg`;
          await writeAtomic(join(output, file), bytes);
          entry = { file, bytes: bytes.length, sha256: hash(bytes) };
        }
        entries[key(z, x, y)] = entry; columns[x][key(z, x, y)] = entry;
        files++; totalBytes += entry.bytes;
      }
      if (!reusable) await json(checkpoint, { recipe: PYRAMID_RECIPE, baseManifestSha256: BMNG_PACK.sha256, tiles: entries });
      onProgress(`BMNG pyramid z${z} row${y + 1}/${count}: ${reusable ? 'verified reuse' : 'cooked'}; files=${files}`);
    }
    const indexes = {};
    for (let x = 0; x < count * 2; x++) {
      const file = `columns/${z}/${x}.json`;
      indexes[`${z}/${x}`] = { file, ...await json(join(output, file), { version: 1, tiles: columns[x] }) };
    }
    const file = `levels/${z}.json`;
    levels[String(z)] = { file, ...await json(join(output, file), { version: 1, zoom: z, columns: indexes }) };
  }
  if (files !== 43688) throw Error('Pyramid coverage count');
  const manifest = { version: 3, status: 'complete', recipe: PYRAMID_RECIPE,
    baseManifestSha256: BMNG_PACK.sha256, sourceSha256: BMNG_PACK.sourceSha256,
    source: baseManifest.source, minZoom: 1, maxZoom: 7, tileSize: 512, levels };
  const identity = await json(join(output, 'manifest.json'), manifest);
  return { files, totalBytes, ...identity };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  console.log(JSON.stringify(await cookBmngPyramid(process.argv[2] || 'assets/world/imagery/nasa-bmng-august')));
}
