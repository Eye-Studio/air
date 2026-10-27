import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { cookWorldcoverTile, ANNUAL_RECIPE } from './cook-worldcover-tile.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const SHA = /^[a-f0-9]{64}$/;
export function validateDetailPreparation(manifest) {
  if (manifest?.version !== 1 || !['worldcover2021-erp-bilinear-linear-srgb-alpha-png-v1', ANNUAL_RECIPE].includes(manifest.recipe)
    || manifest.status !== 'partial-source-integration' || manifest.license !== 'CC-BY-4.0'
    || !Array.isArray(manifest.tiles) || manifest.tiles.length < 1 || manifest.tiles.length > 64)
    throw Error('WorldCover preparation manifest');
  const keys = new Set();
  for (const entry of manifest.tiles) {
    const tile = worldcoverOutputTileAt(entry.latitude, entry.longitude, entry.zoom);
    if (entry.zoom < (manifest.recipe === ANNUAL_RECIPE ? 8 : 11) || entry.key !== tile.key || keys.has(tile.key)
      || entry.file !== `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`
      || !Number.isInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > 2 * 1024 * 1024
      || !SHA.test(entry.sha256) || !SHA.test(entry.rgbaSha256)) throw Error('WorldCover prepared tile identity');
    keys.add(tile.key);
  }
  return manifest;
}

export async function prepareWorldcoverDetail(root = 'assets/world/imagery/esa-worldcover-2021/annual-v2', { cook = cookWorldcoverTile } = {}) {
  root = resolve(root);
  const manifest = validateDetailPreparation(JSON.parse(await readFile(join(root, 'preparation.json'), 'utf8')));
  const prepared = [];
  for (const entry of manifest.tiles) {
    let bytes;
    try { bytes = await readFile(join(root, entry.file)); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const receipt = await cook({ ...entry, root, annualFallback: manifest.recipe === ANNUAL_RECIPE,
        sourceRoot: manifest.recipe === ANNUAL_RECIPE ? resolve(root, '..', 'source') : undefined });
      if (receipt.sha256 !== entry.sha256 || receipt.rgbaSha256 !== entry.rgbaSha256)
        throw Error('WorldCover newly cooked generation differs from pinned preparation');
      bytes = await readFile(join(root, entry.file));
    }
    if (bytes.length !== entry.bytes || hash(bytes) !== entry.sha256) throw Error('WorldCover permanent cooked asset integrity');
    const image = PNG.sync.read(bytes, { checkCRC: true });
    if (image.width !== 512 || image.height !== 512 || hash(image.data) !== entry.rgbaSha256)
      throw Error('WorldCover decoded pixel integrity');
    prepared.push({ key: entry.key, bytes: bytes.length, rgbaSha256: entry.rgbaSha256 });
  }
  return { status: 'partial-source-integration', tiles: prepared };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await prepareWorldcoverDetail(), null, 2));
