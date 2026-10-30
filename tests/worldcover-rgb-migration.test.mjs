import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { migrateWorldcoverRgbPack, OLD_RECIPE } from '../tools/migrate-worldcover-rgb-pack.mjs';
import { ANNUAL_RECIPE } from '../tools/cook-worldcover-tile.mjs';
import { WORLDCOVER_SOURCE, worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => JSON.stringify(value, null, 2) + '\n';
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'air-rgb-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inputRoot = join(root, 'annual-v2'), outputRoot = join(root, 'annual-v3');
  const tile = worldcoverOutputTileAt(46.5, 9.5, 12);
  const file = `tiles/12/${tile.x}/${tile.y}.png`;
  const data = Buffer.alloc(512 * 512 * 4);
  // Include nonzero RGB under transparent alpha, partial alpha, and opaque data.
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 117; data[i + 1] = 145; data[i + 2] = 174; data[i + 3] = (i / 4) % 256;
  }
  const png = PNG.sync.write({ width: 512, height: 512, data }, { colorType: 6 });
  const entry = { latitude: 46.5, longitude: 9.5, zoom: 12, key: tile.key,
    file, bytes: png.length, sha256: sha(png), rgbaSha256: sha(data), nodataPixels: 261120,
    customGeoMetadata: { retained: true } };
  const preparation = { version: 1, status: 'partial-source-integration', recipe: OLD_RECIPE,
    license: 'CC-BY-4.0', attribution: 'ESA WorldCover test fixture',
    coverageClaim: 'Only synthetic listed tile', tiles: [entry] };
  const recipe = { version: 1, recipe: OLD_RECIPE, parentZoom: 9, detailZooms: [10, 11, 12],
    regions: [{ latitude: 46.5, longitude: 9.5 }] };
  const pngPath = join(inputRoot, file);
  await mkdir(join(inputRoot, 'tiles/12', `${tile.x}`), { recursive: true });
  await writeFile(pngPath, png);
  const save = async () => {
    await writeFile(join(inputRoot, 'preparation.json'), encode(preparation));
    await writeFile(join(inputRoot, 'recipe.json'), encode(recipe));
  };
  await save();
  return { inputRoot, outputRoot, data, png, pngPath, entry, preparation, recipe, save };
}

test('exact R/B permutation preserves every alpha byte, transparent padding and old files', async t => {
  const f = await fixture(t);
  const before = await Promise.all(['preparation.json', 'recipe.json', f.entry.file].map(p => readFile(join(f.inputRoot, p))));
  const result = await migrateWorldcoverRgbPack(f);
  assert.equal(result.tiles, 1); assert.equal(result.files.length, 4);
  const correctedBytes = await readFile(join(f.outputRoot, f.entry.file));
  const corrected = PNG.sync.read(correctedBytes);
  for (let i = 0; i < f.data.length; i += 4) {
    assert.equal(corrected.data[i], f.data[i + 2]);
    assert.equal(corrected.data[i + 1], f.data[i + 1]);
    assert.equal(corrected.data[i + 2], f.data[i]);
    assert.equal(corrected.data[i + 3], f.data[i + 3]);
  }
  const manifest = JSON.parse(await readFile(join(f.outputRoot, 'preparation.json')));
  const recipe = JSON.parse(await readFile(join(f.outputRoot, 'recipe.json')));
  const receipt = JSON.parse(await readFile(join(f.outputRoot, f.entry.file.replace('.png', '.json'))));
  assert.equal(manifest.recipe, ANNUAL_RECIPE); assert.equal(recipe.recipe, ANNUAL_RECIPE);
  assert.deepEqual(manifest.source.bands, WORLDCOVER_SOURCE.bands);
  assert.equal(manifest.source.recipe.id, WORLDCOVER_SOURCE.recipe.id);
  assert.deepEqual(recipe.regions, f.recipe.regions);
  assert.deepEqual(manifest.tiles[0].customGeoMetadata, f.entry.customGeoMetadata);
  assert.equal(manifest.tiles[0].nodataPixels, f.entry.nodataPixels);
  assert.equal(manifest.tiles[0].sha256, sha(correctedBytes));
  assert.equal(manifest.tiles[0].rgbaSha256, sha(corrected.data));
  assert.equal(receipt.migration.inputSha256, sha(f.png));
  assert.equal(receipt.migration.inputRgbaSha256, sha(f.data));
  assert.equal(manifest.migration.oldRecipe, OLD_RECIPE);
  assert.equal(manifest.migration.inputPreparationSha256, sha(before[0]));
  assert.equal(manifest.migration.inputRecipeSha256, sha(before[1]));
  assert.match(manifest.migration.limitations, /not a TIFF recook/);
  for (const [i, path] of ['preparation.json', 'recipe.json', f.entry.file].entries())
    assert.deepEqual(await readFile(join(f.inputRoot, path)), before[i]);
  assert.equal(result.preparationSha256, sha(await readFile(join(f.outputRoot, 'preparation.json'))));
  assert.equal(result.totalBytes, result.files.reduce((sum, entry) => sum + entry.bytes, 0));
});

test('repeated migration is byte-identical; foreign output cannot be overwritten', async t => {
  const f = await fixture(t);
  const first = await migrateWorldcoverRgbPack(f);
  assert.deepEqual(await migrateWorldcoverRgbPack(f), first);
  const path = join(f.outputRoot, f.entry.file);
  await writeFile(path, 'foreign');
  await assert.rejects(migrateWorldcoverRgbPack(f), /immutable asset/);
  assert.equal(await readFile(path, 'utf8'), 'foreign');
});

test('corrupt PNG bytes or decoded RGBA hashes fail before publishing', async t => {
  const f = await fixture(t);
  await writeFile(f.pngPath, Buffer.from('corrupt'));
  await assert.rejects(migrateWorldcoverRgbPack(f), /PNG integrity/);
  await writeFile(f.pngPath, f.png);
  f.entry.rgbaSha256 = '0'.repeat(64); await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /RGBA integrity/);
  await assert.rejects(readdir(f.outputRoot), { code: 'ENOENT' });
});

test('safe geotile identity rejects traversal, absolute paths, aliasing and wrong coordinates', async t => {
  const f = await fixture(t);
  const original = { ...f.entry };
  for (const file of ['../escape.png', '/tiles/12/4312/989.png', 'tiles\\12\\4312\\989.png',
    'tiles/12/04312/989.png', 'tiles/12/4312/990.png']) {
    f.entry.file = file; await f.save();
    await assert.rejects(migrateWorldcoverRgbPack(f), /geotile/);
  }
  Object.assign(f.entry, original); f.entry.key = 'imagery/12/0/0'; await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /geotile/);
  await assert.rejects(migrateWorldcoverRgbPack({ ...f, outputRoot: f.inputRoot }), /disjoint/);
});

test('unknown recipes and license changes fail closed', async t => {
  const f = await fixture(t);
  f.recipe.recipe = ANNUAL_RECIPE; await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /known old recipe/);
  f.recipe.recipe = OLD_RECIPE; f.preparation.recipe = 'unknown'; await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /known old recipe/);
  f.preparation.recipe = OLD_RECIPE; f.preparation.license = 'unknown'; await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /license/);
});

test('wrong dimensions reject even when both input hashes were supplied honestly', async t => {
  const f = await fixture(t);
  const data = Buffer.alloc(4 * 4 * 4);
  const bytes = PNG.sync.write({ width: 4, height: 4, data }, { colorType: 6 });
  await writeFile(f.pngPath, bytes);
  Object.assign(f.entry, { bytes: bytes.length, sha256: sha(bytes), rgbaSha256: sha(data) });
  await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /dimensions/);
});

test('all inputs are preflighted before any output is published', async t => {
  const f = await fixture(t);
  f.preparation.tiles.push({ ...f.entry }); await f.save();
  await assert.rejects(migrateWorldcoverRgbPack(f), /identity/);
  await assert.rejects(readdir(f.outputRoot), { code: 'ENOENT' });
});
