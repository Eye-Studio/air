import { createHash } from 'node:crypto';
import { readFile, realpath, lstat } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { ANNUAL_RECIPE } from './cook-worldcover-tile.mjs';
import { WORLDCOVER_SOURCE, worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';
import { writeImmutableAsset } from './immutable-asset.mjs';

export const OLD_RECIPE = 'worldcover2021-2020-erp-overview-linear-srgb-alpha-png-v2';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const contained = (root, path) => {
  const rel = relative(root, path);
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../');
};

async function noSymlinkAncestors(path) {
  for (let current = path; ; current = dirname(current)) {
    try {
      if ((await lstat(current)).isSymbolicLink()) throw Error('Migration symlink path rejected');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(current) === current) break;
  }
}

/** Offline exact R/B permutation of verified old cooked pixels; never reads TIFFs. */
export async function migrateWorldcoverRgbPack({
  inputRoot = 'assets/world/imagery/esa-worldcover-2021/annual-v2',
  outputRoot = 'assets/world/imagery/esa-worldcover-2021/annual-v3',
} = {}) {
  inputRoot = await realpath(resolve(inputRoot));
  outputRoot = resolve(outputRoot);
  await noSymlinkAncestors(outputRoot);
  if (inputRoot === outputRoot || contained(inputRoot, outputRoot) || contained(outputRoot, inputRoot))
    throw Error('Migration roots must be disjoint');
  const preparationBytes = await readFile(join(inputRoot, 'preparation.json'));
  const recipeBytes = await readFile(join(inputRoot, 'recipe.json'));
  const preparation = JSON.parse(preparationBytes), recipe = JSON.parse(recipeBytes);
  if (preparation.version !== 1 || recipe.version !== 1
    || preparation.recipe !== OLD_RECIPE || recipe.recipe !== OLD_RECIPE)
    throw Error('Migration requires known old recipe');
  if (preparation.license !== 'CC-BY-4.0' || !preparation.attribution?.trim()
    || recipe.license !== undefined && recipe.license !== 'CC-BY-4.0')
    throw Error('Migration license/attribution mismatch');
  if (!Array.isArray(preparation.tiles) || preparation.tiles.length < 1 || preparation.tiles.length > 64)
    throw Error('Migration tile budget');
  const migration = {
    method: 'exact-cooked-rgba-red-blue-permutation-v1',
    oldRecipe: OLD_RECIPE,
    inputPreparationSha256: sha(preparationBytes),
    inputRecipeSha256: sha(recipeBytes),
    limitations: 'Offline cooked PNG channel correction, not a TIFF recook or new source acquisition',
  };
  const source = { ...WORLDCOVER_SOURCE, years: [2021, 2020], attribution: preparation.attribution };
  const outputs = [], tiles = [], seen = new Set();
  // Verify the whole pack before publishing any output, including partial packs.
  for (const entry of preparation.tiles) {
    const match = typeof entry.file === 'string' && /^tiles\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(entry.file);
    if (!match) throw Error('Unsafe migration geotile path');
    const [, z, x, y] = match;
    const tile = worldcoverOutputTileAt(entry.latitude, entry.longitude, entry.zoom);
    if (entry.file !== `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`
      || entry.key !== tile.key || Number(z) !== entry.zoom || Number(x) !== tile.x || Number(y) !== tile.y
      || seen.has(entry.file)) throw Error('Migration geotile identity mismatch');
    seen.add(entry.file);
    const inputPath = await realpath(join(inputRoot, entry.file));
    if (!contained(inputRoot, inputPath)) throw Error('Unsafe migration input path');
    const bytes = await readFile(inputPath);
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > 2 * 1024 * 1024
      || bytes.length !== entry.bytes || !/^[a-f0-9]{64}$/.test(entry.sha256) || sha(bytes) !== entry.sha256)
      throw Error('Migration input PNG integrity mismatch');
    // Check IHDR before decoding to bound allocations even for malformed input.
    if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      || bytes.toString('ascii', 12, 16) !== 'IHDR'
      || bytes.readUInt32BE(16) !== 512 || bytes.readUInt32BE(20) !== 512)
      throw Error('Migration PNG dimensions must be 512x512');
    const decoded = PNG.sync.read(bytes, { checkCRC: true });
    if (decoded.width !== 512 || decoded.height !== 512 || decoded.data.length !== 512 * 512 * 4
      || !/^[a-f0-9]{64}$/.test(entry.rgbaSha256) || sha(decoded.data) !== entry.rgbaSha256)
      throw Error('Migration input RGBA integrity mismatch');
    const data = Buffer.from(decoded.data);
    for (let i = 0; i < data.length; i += 4) {
      const red = data[i]; data[i] = data[i + 2]; data[i + 2] = red;
    }
    const corrected = PNG.sync.write({ width: 512, height: 512, data }, { colorType: 6 });
    const provenance = { ...migration, inputFile: entry.file, inputBytes: bytes.length,
      inputSha256: entry.sha256, inputRgbaSha256: entry.rgbaSha256 };
    const updated = { ...entry, bytes: corrected.length, sha256: sha(corrected),
      rgbaSha256: sha(data), migration: provenance };
    tiles.push(updated);
    outputs.push({ file: entry.file, data: corrected });
    outputs.push({ file: entry.file.replace(/\.png$/, '.json'),
      data: json({ version: 1, status: 'migrated-tile', recipe: ANNUAL_RECIPE,
        ...updated, source, license: preparation.license, attribution: preparation.attribution }) });
  }
  outputs.push({ file: 'recipe.json', data: json({ ...recipe, recipe: ANNUAL_RECIPE,
    license: preparation.license, attribution: preparation.attribution, source, migration }) });
  outputs.push({ file: 'preparation.json', data: json({ ...preparation, recipe: ANNUAL_RECIPE,
    source, migration, tiles }) });
  const files = [];
  for (const { file, data } of outputs) {
    const target = join(outputRoot, file);
    await noSymlinkAncestors(target);
    await writeImmutableAsset(target, data);
    files.push({ file, bytes: data.length, sha256: sha(data) });
  }
  return { tiles: tiles.length, files, totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    pngBytes: files.filter(f => f.file.endsWith('.png')).reduce((n, f) => n + f.bytes, 0),
    preparationSha256: files.find(f => f.file === 'preparation.json').sha256,
    recipeSha256: files.find(f => f.file === 'recipe.json').sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [inputRoot, outputRoot] = process.argv.slice(2);
  console.log(JSON.stringify(await migrateWorldcoverRgbPack({ inputRoot, outputRoot }), null, 2));
}
