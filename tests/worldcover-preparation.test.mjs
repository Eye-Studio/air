import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { prepareWorldcoverDetail, validateDetailPreparation } from '../tools/prepare-worldcover-detail.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pinned = JSON.parse(await readFile(new URL('../assets/world/imagery/esa-worldcover-2021/preparation.json', import.meta.url), 'utf8'));
test('tracked preparation identifies real tiles but never claims a whole 10m planet', () => {
  validateDetailPreparation(pinned);
  assert.equal(pinned.tiles.length, 2);
  assert.match(pinned.coverageClaim, /not a complete/);
  for (const alter of [m => m.tiles.push(m.tiles[0]), m => m.tiles[0].file = '../foreign.png',
    m => m.tiles[0].key = 'imagery/12/0/0', m => m.tiles[0].rgbaSha256 = 'bad',
    m => m.status = 'complete', m => m.tiles[0].zoom = 7]) {
    const manifest = structuredClone(pinned); alter(manifest);
    assert.throws(() => validateDetailPreparation(manifest), /WorldCover|zoom/);
  }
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
