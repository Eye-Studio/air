import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cookWorldcoverTile, ANNUAL_RECIPE } from './cook-worldcover-tile.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

export function annualTargets(recipe) {
  if (recipe?.version !== 1 || recipe.recipe !== ANNUAL_RECIPE || recipe.parentZoom !== 9
    || JSON.stringify(recipe.detailZooms) !== '[10,11,12]' || !Array.isArray(recipe.regions)
    || recipe.regions.length < 1 || recipe.regions.length > 8) throw Error('Annual photographic recipe budget');
  const targets = new Map(), z = recipe.parentZoom, step = 180 / 2 ** z;
  const add = (latitude, longitude, zoom) => {
    const tile = worldcoverOutputTileAt(latitude, longitude, zoom);
    targets.set(tile.key, { latitude, longitude, zoom, key: tile.key });
  };
  for (const { latitude, longitude } of recipe.regions) {
    worldcoverOutputTileAt(latitude, longitude, z);
    const lon = ((longitude % 360 + 540) % 360) - 180;
    const x = Math.floor((lon + 180) / step - .5);
    const y = Math.max(0, Math.min(2 ** z - 2, Math.floor((90 - latitude) / step - .5)));
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++)
      add(90 - (y + dy + .5) * step, -180 + (x + dx + .5) * step, z);
    for (const zoom of recipe.detailZooms) add(latitude, longitude, zoom);
  }
  return [...targets.values()];
}

export async function cookAnnualPack(root = 'assets/world/imagery/esa-worldcover-2021/annual-v3', { onProgress = console.log } = {}) {
  root = resolve(root);
  const recipe = JSON.parse(await readFile(join(root, 'recipe.json'), 'utf8'));
  const tiles = [];
  for (const target of annualTargets(recipe)) {
    const receipt = await cookWorldcoverTile({ ...target, annualFallback: true,
      root, sourceRoot: resolve(root, '..', 'source') });
    tiles.push({ ...target, file: receipt.file, bytes: receipt.bytes,
      sha256: receipt.sha256, rgbaSha256: receipt.rgbaSha256, nodataPixels: receipt.nodataPixels });
    onProgress(`${tiles.length} ${target.key} ${receipt.bytes} bytes / nodata ${receipt.nodataPixels}`);
  }
  const manifest = { version: 1, status: 'partial-source-integration', recipe: ANNUAL_RECIPE,
    license: 'CC-BY-4.0', attribution: 'ESA WorldCover project 2020/2021 / Contains modified Copernicus Sentinel data (2020/2021) processed by ESA WorldCover consortium',
    coverageClaim: 'Only listed prepared regions/levels; not whole-world10m coverage', tiles };
  let previous;
  try { previous = JSON.parse(await readFile(join(root, 'preparation.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous && JSON.stringify(previous) !== JSON.stringify(manifest)) throw Error('Annual prepared generation differs; preserve previous manifest');
  if (!previous) {
    await writeFile(join(root, 'preparation.json.tmp'), JSON.stringify(manifest, null, 2) + '\n');
    await rename(join(root, 'preparation.json.tmp'), join(root, 'preparation.json'));
  }
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(await cookAnnualPack(), null, 2));
