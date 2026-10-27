import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { prepareCopernicusWindow } from '../tools/prepare-copernicus-window.mjs';
import { sampleCopernicusWindow } from '../engine/terrain/copernicus-source.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';

test('unintegrated source windows and raw ranges cannot enter the public terrain package', () => {
  for (const path of ['assets/world/terrain/copernicus-dem-30m',
    'assets/world/terrain/copernicus-dem-30m/source/N46E009/manifest.json',
    'assets/world/terrain/copernicus-dem-30m/windows/candidate.bin']) {
    assert.equal(includeReleaseAsset(path), false);
  }
});

test('source window rejects unbounded dimensions before any acquisition', async () => {
  for (const size of [0, 2, 512, 1027, NaN, Infinity]) {
    await assert.rejects(prepareCopernicusWindow({ latitude: 46.5, longitude: 9.5, size,
      fetch: () => assert.fail('invalid request acquired data') }), /window size/);
  }
});

for (const [name, id, originIndex, posting, digest] of [
  ['alps', 'N46_00_E009_00', '1544-1544-513', 1 / 3600, '3ba151ea24fc682662c4afb92112403b8598c0642c43c47599c11c59036af515'],
  ['moscow', 'N55_00_E037_00', '1232-644-513', 1 / 2400, '7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a'],
]) {
  test(`actual prepared ${name} heights have pinned identity and point-grid geometry`, async t => {
    const base = `../assets/world/terrain/copernicus-dem-30m/windows/Copernicus_DSM_COG_10_${id}_DEM/${originIndex}`;
    let bytes, receipt;
    try {
      bytes = await readFile(new URL(base + '.bin', import.meta.url));
      receipt = JSON.parse(await readFile(new URL(base + '.json', import.meta.url), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') { t.skip('permanent research source window not prepared on this host'); return; }
      throw error;
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
    assert.equal(receipt.sha256, digest); assert.equal(bytes.length, 513 * 513 * 4);
    assert.equal(receipt.grid, 'PixelIsPoint'); assert.equal(receipt.verticalCrs, 3855);
    assert.ok(Math.abs(receipt.step[0] - posting) <= 2 * Number.EPSILON * posting);
    assert.ok(Math.abs(receipt.step[1] + 1 / 3600) <= 2 * Number.EPSILON / 3600);
    const raster = new Float32Array(513 * 513);
    const raw = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < raster.length; i++) raster[i] = raw.getFloat32(i * 4, true);
    let minimum = Infinity, maximum = -Infinity, dx = 0, dy = 0;
    for (let i = 0; i < raster.length; i++) {
      const value = raster[i];
      assert.ok(Number.isFinite(value)); minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
      if (i % 513) dx = Math.max(dx, Math.abs(value - raster[i - 1]));
      if (i >= 513) dy = Math.max(dy, Math.abs(value - raster[i - 513]));
    }
    assert.equal(receipt.minimum, minimum); assert.equal(receipt.maximum, maximum);
    assert.deepEqual(receipt.maximumNeighborDelta, [dx, dy]);
    const patch = { raster, sourceWidth: 513, sourceHeight: 513, window: [0, 0, 513, 513],
      origin: receipt.origin, resolution: receipt.step };
    const center = sampleCopernicusWindow(patch, receipt.origin[1] + 256 * receipt.step[1],
      receipt.origin[0] + 256 * receipt.step[0]);
    assert.equal(center, raster[256 * 513 + 256]);
    const field = createPointHeightField(bytes, receipt);
    assert.equal(field.minimum, minimum); assert.equal(field.maximum, maximum);
    assert.deepEqual(field.maximumNeighborDelta, [dx, dy]);
    for (const [x, y] of [[0, 0], [256, 256], [512, 512], [130.25, 280.75]]) {
      const phi = receipt.origin[1] + y * receipt.step[1], lambda = receipt.origin[0] + x * receipt.step[0];
      assert.ok(Math.abs(field.sample(phi, lambda).height - sampleCopernicusWindow(patch, phi, lambda)) < 1e-6);
    }
  });
}
