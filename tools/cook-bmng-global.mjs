import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fromFile } from 'geotiff';
import jpeg from 'jpeg-js';
import { BMNG_IDS, validateBmngGeometry } from './acquire-bmng-global.mjs';

const W = 86400, H = 43200, SOURCE_EDGE = 21600;
const RECIPE = 'bmng-erp7-linear-bilinear-v1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const keyOf = (x, y) => `imagery/7/${x}/${y}`;
const decode = Float64Array.from({ length: 256 }, (_, value) => {
  const s = value / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
});
const encode = Uint8Array.from({ length: 65536 }, (_, value) => {
  const s = value / 65535; return Math.round(255 * (s <= .0031308 ? 12.92 * s : 1.055 * s ** (1 / 2.4) - .055));
});

export function bmngRowPlan(y) {
  if (!Number.isInteger(y) || y < 0 || y >= 128) throw RangeError('BMNG output row');
  const scale = H / (128 * 512);
  return { scale, first: Math.max(0, Math.floor((y * 512 + .5) * scale - .5)),
    last: Math.min(H, Math.floor(((y + 1) * 512 - .5) * scale - .5) + 2) };
}

/** Global texel-center sampling, longitude wrap and polar clamp; linear-light RGB. */
export function resampleBmngTile(stripe, firstRow, x, y) {
  if (!Number.isInteger(x) || x < 0 || x >= 256) throw RangeError('BMNG output column');
  const plan = bmngRowPlan(y);
  if (!(stripe instanceof Uint8Array) || firstRow !== plan.first || stripe.length !== W * (plan.last - plan.first) * 3) {
    throw RangeError('BMNG source stripe');
  }
  const out = new Uint8Array(512 * 512 * 4);
  const horizontal = Array.from({ length: 512 }, (_, i) => {
    const g = (x * 512 + i + .5) * plan.scale - .5, floor = Math.floor(g);
    return [((floor % W) + W) % W, ((floor + 1) % W + W) % W, g - floor];
  });
  for (let row = 0; row < 512; row++) {
    const g = Math.max(0, Math.min(H - 1, (y * 512 + row + .5) * plan.scale - .5));
    const low = Math.floor(g), fy = g - low, high = Math.min(H - 1, low + 1);
    const a = (low - firstRow) * W * 3, b = (high - firstRow) * W * 3;
    for (let col = 0; col < 512; col++) {
      const [left, right, fx] = horizontal[col], target = (row * 512 + col) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const top = decode[stripe[a + left * 3 + channel]] * (1 - fx) + decode[stripe[a + right * 3 + channel]] * fx;
        const bottom = decode[stripe[b + left * 3 + channel]] * (1 - fx) + decode[stripe[b + right * 3 + channel]] * fx;
        out[target + channel] = encode[Math.max(0, Math.min(65535, Math.round((top * (1 - fy) + bottom * fy) * 65535)))];
      }
      out[target + 3] = 255;
    }
  }
  return out;
}

async function fileSha(path) {
  const hash = createHash('sha256'); for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
async function atomicJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const bytes = JSON.stringify(value, null, 2) + '\n';
  await writeFile(path + '.tmp', bytes); await rename(path + '.tmp', path);
  return Buffer.from(bytes);
}

export async function beginBmngGeneration(output, sourceSha256) {
  let existing;
  try { existing = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing && (existing.version !== 2 || existing.sourceSha256 !== sourceSha256 || existing.recipe !== RECIPE)) {
    throw Error('BMNG existing root generation mismatch');
  }
  // Reverification must not hide a previously complete immutable generation.
  if (existing?.status === 'complete') return;
  await atomicJson(join(output, 'manifest.json'), { version: 2, status: 'partial', sourceSha256, recipe: RECIPE });
}

export async function cookBmngGlobal(root, { onProgress = console.log } = {}) {
  root = resolve(root);
  const sourceBytes = await readFile(join(root, 'source-manifest.json'));
  const source = JSON.parse(sourceBytes), sourceSha256 = sha(sourceBytes);
  if (source.version !== 1 || source.month !== '2004-08' || source.status !== 'complete'
    || Object.keys(source.tiles).length !== 8) throw Error('Complete global BMNG source required');
  const output = join(root, 'tiles'), opened = [];
  const columns = Array.from({ length: 256 }, () => ({}));
  try {
    for (const id of BMNG_IDS) {
      const entry = source.tiles[id], file = `source/world.200408.3x21600x21600.${id}_geo.tif`;
      if (entry?.file !== file || (await stat(join(root, file))).size !== entry.bytes
        || await fileSha(join(root, file)) !== entry.sha256) throw Error(`BMNG source integrity ${id}`);
      const tiff = await fromFile(join(root, file)); opened.push(tiff);
      const image = await tiff.getImage(); validateBmngGeometry(image, id);
      if (image.getFileDirectory().getValue('RowsPerStrip') !== 1) throw Error('BMNG cooker requires bounded row strips');
    }
    const images = await Promise.all(opened.map(tiff => tiff.getImage()));
    await beginBmngGeneration(output, sourceSha256);
    for (let y = 0; y < 128; y++) {
      const rowPath = join(output, `rows/7/${y}.json`);
      let saved = null;
      try { saved = JSON.parse(await readFile(rowPath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (saved && (saved.version !== 1 || saved.recipe !== RECIPE || saved.sourceSha256 !== sourceSha256 || saved.quality !== 90)) throw Error('BMNG existing cooked generation mismatch');
      const rowTiles = {};
      let reusable = !!saved && Object.keys(saved.tiles || {}).length === 256;
      if (reusable) for (let x = 0; x < 256; x++) {
        const entry = saved.tiles[keyOf(x, y)], file = `7/${x}/${y}.jpg`;
        try {
          if (entry?.file !== file || (await stat(join(output, file))).size !== entry.bytes
            || await fileSha(join(output, file)) !== entry.sha256) { reusable = false; break; }
        } catch (error) { if (error.code !== 'ENOENT') throw error; reusable = false; break; }
      }
      if (reusable) Object.assign(rowTiles, saved.tiles);
      else {
        const plan = bmngRowPlan(y), stripe = new Uint8Array(W * (plan.last - plan.first) * 3);
        // One global row stripe (~84MiB), not any whole RGB source image.
        for (let hemisphere = 0; hemisphere < 2; hemisphere++) {
          const first = Math.max(plan.first, hemisphere * SOURCE_EDGE), last = Math.min(plan.last, (hemisphere + 1) * SOURCE_EDGE);
          if (last <= first) continue;
          for (let column = 0; column < 4; column++) {
            const pixels = await images[hemisphere * 4 + column].readRasters({
              window: [0, first - hemisphere * SOURCE_EDGE, SOURCE_EDGE, last - hemisphere * SOURCE_EDGE], interleave: true });
            for (let row = 0; row < last - first; row++) stripe.set(
              pixels.subarray(row * SOURCE_EDGE * 3, (row + 1) * SOURCE_EDGE * 3),
              ((first - plan.first + row) * W + column * SOURCE_EDGE) * 3);
          }
        }
        for (let x = 0; x < 256; x++) {
          const rgba = resampleBmngTile(stripe, plan.first, x, y);
          const bytes = jpeg.encode({ data: rgba, width: 512, height: 512 }, 90).data;
          const file = `7/${x}/${y}.jpg`, path = join(output, file);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path + '.tmp', bytes); await rename(path + '.tmp', path);
          rowTiles[keyOf(x, y)] = { file, bytes: bytes.length, sha256: sha(bytes) };
        }
        await atomicJson(rowPath, { version: 1, recipe: RECIPE, sourceSha256, quality: 90, tiles: rowTiles });
      }
      for (let x = 0; x < 256; x++) columns[x][keyOf(x, y)] = rowTiles[keyOf(x, y)];
      onProgress(`BMNG global row ${y + 1}/128: ${reusable ? 'verified reuse' : 'cooked256'}; files=${(y + 1) * 256}`);
    }
    const indexes = {};
    for (let x = 0; x < 256; x++) {
      const file = `columns/7/${x}.json`, bytes = await atomicJson(join(output, file), { version: 1, tiles: columns[x] });
      indexes[`7/${x}`] = { file, bytes: bytes.length, sha256: sha(bytes) };
    }
    await atomicJson(join(output, 'manifest.json'), { version: 2, status: 'complete',
      sourceSha256, recipe: RECIPE, source: { id: 'nasa-bmng-200408', month: '2004-08', sourceResolutionMeters: 500,
        sourceSpacingArcseconds: 15, attribution: source.provider, sourcePage: source.sourcePage },
      zoom: 7, tileSize: 512, columns: indexes });
    return { files: 32768, sourceSha256 };
  } finally { for (const tiff of opened) await tiff.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  console.log(JSON.stringify(await cookBmngGlobal(process.argv[2] || 'assets/world/imagery/nasa-bmng-august')));
}
