import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { geographicToSwiss, swissToGeographic } from '../tools/swissimage-projection.mjs';
import { swissimageOutputTileAt } from '../engine/world/swissimage-source.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';
import {
  cookSwissimageTile,
  selectSwissOverview,
  sampleSwissWindow,
} from '../tools/cook-swissimage-tile.mjs';

test('LV95 follows official published Bern reference, not axis-swapped degree coordinates', () => {
  // Swisstopo REFRAME Report16-03, section4.1.6, published two-dimensional example.
  const [east, north] = geographicToSwiss(46.95108, 7.43863);
  assert.ok(Math.hypot(east - 2599999.810602969, north - 1199999.6813454267) < 0.03);
  const [e, n] = geographicToSwiss(46.5, 9.5);
  assert.equal(Math.floor(e / 1000), 2758);
  assert.equal(Math.floor(n / 1000), 1151);
});

test('regional projection round trips preserve coordinates and reject invalid frames', () => {
  for (const [lat, lon] of [
    [46.5, 9.5],
    [47.5, 8.5],
    [45.9, 6.2],
    [46, 10.3],
  ]) {
    const [e, n] = geographicToSwiss(lat, lon),
      actual = swissToGeographic(e, n);
    assert.ok(Math.abs(actual.latitude - lat) < 1e-7);
    assert.ok(Math.abs(actual.longitude - lon) < 1e-7);
  }
  for (const p of [
    [0, 0],
    [NaN, 9],
    [46, '9'],
    [90, 7],
  ])
    assert.throws(() => geographicToSwiss(...p));
  for (const p of [
    [46, 9],
    [Infinity, 1100000],
    [2700000, 0],
  ])
    assert.throws(() => swissToGeographic(...p));
});

test('regional photos share the global ERP grid while allowing finer levels', () => {
  for (const z of [12, 13, 14])
    assert.deepEqual(swissimageOutputTileAt(46.5, 9.5, z), worldcoverOutputTileAt(46.5, 9.5, z));
  assert.equal(swissimageOutputTileAt(0, 180, 18).x, 0);
  assert.equal(swissimageOutputTileAt(-90, 0, 18).y, 2 ** 18 - 1);
  for (const p of [
    [91, 9, 15],
    [46, 9, 19],
    [46, 9, 11],
    [46, 9, 15.5],
    [46, Infinity, 15],
  ])
    assert.throws(() => swissimageOutputTileAt(...p));
});

test('overview selection retains target footprint, including non-power-of-two last level', () => {
  const sizes = [10000, 5000, 2500, 1250, 625, 313];
  assert.equal(selectSwissOverview(sizes, 0.82), 3);
  assert.equal(selectSwissOverview(sizes, 2.4), 4);
  assert.equal(selectSwissOverview(sizes, 0.01), 0);
  assert.equal(selectSwissOverview(sizes, 4), 5);
  assert.throws(() => selectSwissOverview([10000, 10000], 1));
});

test('linear RGB sampling honors PixelIsArea centers, nodata coverage and source edges', () => {
  const window = {
    raster: new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]),
    window: [0, 0, 2, 2],
    origin: [1000, 2000],
    resolution: [1, -1],
    sourceWidth: 2,
    sourceHeight: 2,
    nodata: null,
  };
  assert.deepEqual(sampleSwissWindow(window, 1000.5, 1999.5), [1, 0, 0, 1]);
  assert.deepEqual(sampleSwissWindow({ ...window, raster: new Uint8ClampedArray(window.raster) }, 1000.5, 1999.5),
    [1, 0, 0, 1], 'GeoTIFF JPEG readRGB returns clamped RGB8 as well as Uint8Array');
  assert.deepEqual(sampleSwissWindow(window, 1001, 1999), [0.5, 0.5, 0.5, 1]);
  assert.deepEqual(sampleSwissWindow(window, 1000, 2000), [1, 0, 0, 1]);
  assert.deepEqual(sampleSwissWindow(window, 999.99, 2000), [0, 0, 0, 0]);
  const missing = { ...window, raster: window.raster.slice(), nodata: 0 };
  missing.raster.fill(0, 0, 3);
  assert.deepEqual(sampleSwissWindow(missing, 1001, 1999), [0.25, 0.5, 0.5, 0.75]);
  assert.throws(
    () =>
      sampleSwissWindow(
        { ...window, window: [1, 1, 2, 2], raster: new Uint8Array(3) },
        1000.5,
        1999.5,
      ),
    /halo/,
  );
});

test('uncovered coordinates publish transparent geographic imagery, not invented land', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'air-swiss-cook-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = {
    latitude: 0,
    longitude: 0,
    root,
    discover: async () => ({ items: [] }),
    fetch: () => assert.fail('unexpected network'),
  };
  const progress = [];
  const receipt = await cookSwissimageTile({ ...options, onProgress: event => progress.push(event) });
  assert.deepEqual(progress.map(event => event.phase), ['discovery', 'projection', 'publication', 'complete']);
  assert.equal(progress.at(-1).coveredPixels, 0);
  assert.equal(receipt.coveredPixels, 0);
  assert.equal(receipt.nodataPixels, 512 * 512);
  const image = PNG.sync.read(await readFile(join(root, receipt.file)));
  assert.ok(image.data.every((value) => value === 0));
  assert.equal((await cookSwissimageTile(options)).sha256, receipt.sha256);
  await writeFile(join(root, receipt.file), new Uint8Array(receipt.bytes));
  await assert.rejects(cookSwissimageTile(options), /Foreign/);
});

test('source limits and cancellation cannot publish an incomplete tile', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'air-swiss-cook-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(cookSwissimageTile({ latitude: 46.5, longitude: 9.5, root, onProgress: null }), /progress port/);
  await assert.rejects(
    cookSwissimageTile({
      latitude: 46.5,
      longitude: 9.5,
      root,
      discover: async () => ({ items: Array(17).fill({}) }),
    }),
    /count budget/,
  );
  const controller = new AbortController();
  controller.abort(Error('camera left'));
  await assert.rejects(
    cookSwissimageTile({
      latitude: 46.5,
      longitude: 9.5,
      root,
      signal: controller.signal,
      discover: async () => ({ items: [] }),
    }),
    /camera left/,
  );
});
