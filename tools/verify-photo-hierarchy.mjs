import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { createStreamedDetailPack } from '../env/browser/streamed-detail-imagery.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';

const ROOT = resolve(import.meta.dirname, '..');

/** Actual prepared sources and production planner/compositor, no network or GPU. */
export async function verifyPhotoHierarchy({ root = ROOT, output, view = {
  latitude: 27.9881, longitude: 86.925, height: 3500,
  footprintBounds: { latMin: 27.97, latMax: 28.005, lonMin: 86.905, lonMax: 86.945 },
} } = {}) {
  const pack = createStreamedDetailPack({ catalog: { version: 1,
    status: 'partial-source-integration', tiles: [] } });
  let plan;
  try { plan = pack.plan(imageryWindowAt(view.latitude, view.longitude, 7), view); }
  finally { pack.dispose(); }
  if (!plan?.streamed) throw Error('No global photographic hierarchy demand');
  const details = [], receipts = [];
  for (const { tile } of plan.tiles) {
    const base = join(root, 'assets/world/imagery/esa-worldcover-2021/on-demand-v2/rgbnir-v3/tiles',
      String(tile.zoom), String(tile.x), String(tile.y));
    const bytes = await readFile(base + '.png'), receipt = JSON.parse(await readFile(base + '.json', 'utf8'));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (receipt.tile?.key !== tile.key || bytes.length !== receipt.bytes || sha256 !== receipt.sha256) {
      throw Error(`Photographic receipt integrity: ${tile.key}`);
    }
    const image = PNG.sync.read(bytes);
    if (image.width !== 512 || image.height !== 512) throw Error('Photo dimensions');
    details.push({ ...image, bounds: tile.bounds, zoom: tile.zoom });
    receipts.push({ key: tile.key, bytes: bytes.length, sha256 });
  }
  const parents = [];
  for (const { tile } of plan.parentPlan.tiles) {
    const bytes = await readFile(join(root, BMNG_PYRAMID.root.slice(1),
      String(tile.zoom), String(tile.x), `${tile.y}.jpg`));
    const image = jpeg.decode(bytes, { useTArray: true });
    parents.push({ ...image, bounds: tile.bounds });
  }
  const fine = details.filter(layer => layer.zoom === plan.zoom);
  const coarse = details.filter(layer => layer.zoom < plan.zoom);
  if (!fine.length || !coarse.length) throw Error('Need actual fine and coarse photo sources');
  const compose = (parents, details) => composeGeographicImagery({ width: 512, height: 512,
    bounds: plan.bounds, parents, details });
  const before = compose(parents, fine), after = compose(parents, details);
  const black = parents.map(layer => ({ ...layer, data: Uint8ClampedArray.from(layer.data,
    (_value, i) => i % 4 === 3 ? 255 : 0) }));
  const coverage = layers => layers.map(layer => ({ ...layer,
    data: Uint8ClampedArray.from(layer.data, (value, i) => i % 4 === 3 ? value : 255) }));
  const fineMask = compose(black, coverage(fine)), coarseMask = compose(black, coverage(coarse));
  let changed = 0, fineNodataFilled = 0;
  for (let i = 0; i < before.length; i += 4) {
    if ([0, 1, 2].some(c => before[i + c] !== after[i + c])) changed++;
    if (fineMask[i] === 0 && coarseMask[i] > 0) fineNodataFilled++;
  }
  if (!fineNodataFilled || !changed) throw Error('Actual coarse photos did not fill any fine nodata');
  if (output) {
    await mkdir(output, { recursive: true });
    for (const [name, data] of [['fine-only', before], ['hierarchy', after]]) {
      await writeFile(join(output, `${name}.png`), PNG.sync.write({ width: 512, height: 512, data }));
    }
  }
  return { view, bounds: plan.bounds, fineLayers: fine.length, coarseLayers: coarse.length,
    pixels: 512 * 512, changed, fineNodataFilled, receipts,
    scope: 'Actual source/planner/CPU compositor comparison, not GPU, ordinary scene, final quality or FPS.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await verifyPhotoHierarchy({ output: process.argv[2] }), null, 2));
}
