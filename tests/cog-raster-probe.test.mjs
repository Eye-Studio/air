import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { probeCogRaster } from '../tools/probe-cog-raster.mjs';

test('raster diagnostic validates its crop and deadline before any filesystem or network IO', async () => {
  const valid = { directory: 'does-not-exist', overview: 3, window: [0, 0, 8, 8], report() {} };
  for (const extra of [{ overview: -1 }, { window: [0, 0, 2000, 2000] },
    { window: [4, 2, 3, 6] }, { deadlineMs: 60001 }, { deadlineMs: 0 }]) {
    await assert.rejects(probeCogRaster({ ...valid, ...extra }), /probe limits/);
  }
});

test('raster diagnostic refuses manifests outside the explicit official provider before networking', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'air-cog-probe-'));
  t.after(() => { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); return rm(directory, { recursive: true, force: true }); });
  for (const url of ['https://example.org/source.tif', 'https://data.geo.admin.ch/other/source.tif',
    'http://data.geo.admin.ch/ch.swisstopo.swissimage-dop10/source.tif']) {
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ url }));
    await assert.rejects(probeCogRaster({ directory, overview: 0, window: [0, 0, 8, 8], report() {} }), /official Swiss COG/);
  }
});
