import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile, stat, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fromFile } from 'geotiff';
import { encodeReliefTile, TILE_SIZE, TILE_CELLS } from '../engine/terrain/relief-tile.mjs';
import { ETOPO60_SOURCE } from '../engine/terrain/etopo-source.mjs';

const SOURCE_SHA = ETOPO60_SOURCE.sha256;
const SOURCE_BYTES = ETOPO60_SOURCE.bytes;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function cookEtopoTiles({ source, output, onProgress = console.log }) {
  source = resolve(source); output = resolve(output);
  if ((await stat(source)).size !== SOURCE_BYTES || await fileDigest(source) !== SOURCE_SHA) {
    throw Error('Pinned ETOPO source size/SHA mismatch');
  }
  await mkdir(output, { recursive: true });
  const manifestPath = resolve(output, 'manifest.json');
  let previous;
  try { previous = JSON.parse(await readFile(manifestPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous && (previous.version !== 1 || previous.sourceSha256 !== SOURCE_SHA)) {
    throw Error('Existing ETOPO tile pack has different provenance');
  }
  const tiff = await fromFile(source);
  let written = 0, reused = 0;
  try {
    const image = await tiff.getImage();
    const keys = image.getGeoKeys(), origin = image.getOrigin(), resolution = image.getResolution();
    if (image.getWidth() !== 21600 || image.getHeight() !== 10800
      || keys.GeographicTypeGeoKey !== 4326 || keys.VerticalCSTypeGeoKey !== 3855
      || keys.GTRasterTypeGeoKey !== 1 || origin[0] !== -180 || origin[1] !== 90
      || Math.abs(resolution[0] - 1 / 60) > 1e-14 || Math.abs(resolution[1] + 1 / 60) > 1e-14) {
      throw Error('Unexpected ETOPO geographic pixel-area geometry/datum');
    }
    const first = await image.readRasters({ window: [0, 0, 21600, 1], interleave: true });
    const last = await image.readRasters({ window: [0, 10799, 21600, 10800], interleave: true });
    const mean = values => values.reduce((sum, v) => sum + v / 21600, 0);
    const northPole = mean(first), southPole = mean(last);
    const manifest = { version: 1, format: 'AIRTile1-f32-geographic', status: 'partial',
      sourceSha256: SOURCE_SHA, sourceBytes: SOURCE_BYTES,
      source: 'NOAA ETOPO2022 v1 60arcsecond ice-surface', horizontalCrs: 4326,
      verticalCrs: 3855, verticalDatum: 'EGM2008', registration: 'pixel-area',
      sourceWidth: 21600, sourceHeight: 10800, spacingDegrees: 1 / 60,
      tileCells: TILE_CELLS, haloPixels: 1, tileSize: TILE_SIZE,
      tileColumns: 72, tileRows: 36, northPole: Math.fround(northPole), southPole: Math.fround(southPole),
      sourceProvenance: '../provenance.json', tiles: {} };
    for (let y = 0; y < 36; y++) {
      const startY = Math.max(0, y * TILE_CELLS - 1);
      const endY = Math.min(10800, (y + 1) * TILE_CELLS + 1);
      // One geographic stripe (~26MiB), never the whole ~0.94GB elevation array.
      const stripe = await image.readRasters({ window: [0, startY, 21600, endY], interleave: true });
      for (let x = 0; x < 72; x++) {
        const key = `relief60/${x}/${y}`, file = `${x}/${y}.airtile`, path = resolve(output, file);
        const old = previous?.tiles?.[key];
        let bytes;
        if (old?.file === file) {
          try {
            const saved = await readFile(path);
            if (saved.length === old.bytes && digest(saved) === old.sha256) { bytes = saved; reused++; }
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        if (!bytes) {
          const values = new Float32Array(TILE_SIZE * TILE_SIZE);
          for (let row = 0; row < TILE_SIZE; row++) {
            const gy = Math.max(0, Math.min(10799, y * TILE_CELLS - 1 + row));
            for (let col = 0; col < TILE_SIZE; col++) {
              const gx = (x * TILE_CELLS - 1 + col + 21600) % 21600;
              values[row * TILE_SIZE + col] = stripe[(gy - startY) * 21600 + gx];
            }
          }
          bytes = encodeReliefTile({ x, y, values, northPole, southPole });
          await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); written++;
        }
        manifest.tiles[key] = { file, bytes: bytes.length, sha256: digest(bytes) };
      }
      if (y === 35) manifest.status = 'complete';
      await writeFile(manifestPath + '.tmp', JSON.stringify(manifest, null, 2) + '\n');
      await rename(manifestPath + '.tmp', manifestPath);
      onProgress(`ETOPO row ${y + 1}/36; written=${written}, reused=${reused}`);
    }
    return manifest;
  } finally { await tiff.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const source = process.argv.find(v => v.startsWith('--source='))?.slice(9);
  if (!source) throw Error('Expected --source=/absolute/pinned/ETOPO.tif');
  const output = process.argv.find(v => v.startsWith('--out='))?.slice(6)
    || resolve(import.meta.dirname, '../assets/world/terrain/global/tiles-60s');
  await cookEtopoTiles({ source, output });
}
