import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { prepareWorldcoverDetail, validateDetailPreparation } from '../tools/prepare-worldcover-detail.mjs';
import { RECIPE, ANNUAL_RECIPE } from '../tools/cook-worldcover-tile.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pinned = JSON.parse(await readFile(new URL('../assets/world/imagery/esa-worldcover-2021/annual-v3/preparation.json', import.meta.url), 'utf8'));
const MOSCOW = {
  key: 'imagery/12/4952/779',
  file: 'tiles/12/4952/779.png',
  bytes: 473992,
  sha256: '1e026c98d78066d8c354ccadf4c2a9c410535ea482a62bda5ae73a933f6c9e97',
  rgbaSha256: '1297666b6bc3c939968ca994f5686e85a1483e01bcf4295de47c71eebaff7f5a',
  nodataPixels: 0,
  latitude: 55.74462890625,
  longitude: 37.63916015625,
  zoom: 12,
};
test('tracked preparation identifies real tiles but never claims a whole 10m planet', () => {
  validateDetailPreparation(pinned);
  assert.equal(pinned.tiles.length, 15);
  assert.match(pinned.coverageClaim, /not whole-world/);
  const moscow = pinned.tiles.find(tile => tile.key === MOSCOW.key);
  assert.deepEqual(moscow, MOSCOW);
  assert.equal(includeReleaseAsset(`assets/world/imagery/esa-worldcover-2021/annual-v3/${MOSCOW.file}`), true);
  for (const alter of [m => m.tiles.push(m.tiles[0]), m => m.tiles[0].file = '../foreign.png',
    m => m.tiles[0].key = 'imagery/12/0/0', m => m.tiles[0].rgbaSha256 = 'bad',
    m => m.status = 'complete', m => m.tiles[0].zoom = 7]) {
    const manifest = structuredClone(pinned); alter(manifest);
    assert.throws(() => validateDetailPreparation(manifest), /WorldCover|zoom/);
  }
});

test('preparation accepts only corrected detail and annual recipe versions', () => {
  validateDetailPreparation({ ...pinned, recipe: ANNUAL_RECIPE });
  const detail = { ...pinned, recipe: RECIPE, tiles: pinned.tiles.filter(tile => tile.zoom >= 11) };
  validateDetailPreparation(detail);
  for (const recipe of ['worldcover2021-erp-bilinear-linear-srgb-alpha-png-v1',
    'worldcover2021-2020-erp-overview-linear-srgb-alpha-png-v2'])
    assert.throws(() => validateDetailPreparation({ ...pinned, recipe }), /manifest/);
});

test('default annual-v3 pack verifies all 15 migrated tiles without cooking', async () => {
  const result = await prepareWorldcoverDetail(undefined, { cook: () => assert.fail('complete pack must not recook') });
  assert.equal(result.tiles.length, 15);
  assert.deepEqual(result.tiles.find(tile => tile.key === MOSCOW.key), {
    key: MOSCOW.key, bytes: MOSCOW.bytes, rgbaSha256: MOSCOW.rgbaSha256,
  });
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'air-worldcover-'));
  t.after(() => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('air-worldcover-'));
    return rm(root, { recursive: true, force: true });
  });
  const pixels = Buffer.alloc(512 * 512 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 90; pixels[i + 1] = 120; pixels[i + 2] = 150; pixels[i + 3] = i % 128 ? 255 : 0;
  }
  const bytes = PNG.sync.write({ data: pixels, width: 512, height: 512 });
  const manifest = structuredClone(pinned); manifest.tiles = [manifest.tiles[0]];
  Object.assign(manifest.tiles[0], { bytes: bytes.length, sha256: sha(bytes), rgbaSha256: sha(pixels) });
  const path = join(root, manifest.tiles[0].file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(join(root, 'preparation.json'), JSON.stringify(manifest));
  return { root, manifest, bytes, pixels, path };
}
test('verified permanent PNG bypasses cooking and checks decoded coverage/color bytes', async t => {
  const f = await fixture(t); await writeFile(f.path, f.bytes);
  const result = await prepareWorldcoverDetail(f.root, { cook() { throw Error('must not fetch or recook'); } });
  assert.equal(result.tiles.length, 1);
  assert.equal(result.tiles[0].rgbaSha256, sha(f.pixels));
  await writeFile(f.path, new Uint8Array(f.bytes.length));
  await assert.rejects(prepareWorldcoverDetail(f.root), /integrity/);
});
test('missing tile invokes bounded cooker once and rejects a foreign decoded generation', async t => {
  const f = await fixture(t); let calls = 0;
  const cook = async options => {
    calls++; assert.equal(options.root, f.root); assert.equal(options.key, f.manifest.tiles[0].key);
    await writeFile(f.path, f.bytes);
    return { sha256: sha(f.bytes), rgbaSha256: sha(f.pixels) };
  };
  await prepareWorldcoverDetail(f.root, { cook }); assert.equal(calls, 1);
  f.manifest.tiles[0].rgbaSha256 = '0'.repeat(64);
  await writeFile(join(f.root, 'preparation.json'), JSON.stringify(f.manifest));
  await assert.rejects(prepareWorldcoverDetail(f.root, { cook }), /decoded pixel integrity/);
  assert.equal(calls, 1);
});
