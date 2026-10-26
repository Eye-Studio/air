import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { planImageryFragments, downloadImageryFragments, curlImageryFetch } from '../tools/imagery-fragments.mjs';
import { imageryTileAt } from '../engine/world/planet-surface-source.mjs';
const tile = imageryTileAt(46.5, 9.5, 7);
test('optional curl port refuses other destinations before starting a child', async () => {
  for (const url of ['http://gibs-a.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi',
    'https://example.com/wms/epsg4326/best/wms.cgi', 'https://gibs-a.earthdata.nasa.gov/elsewhere']) {
    await assert.rejects(curlImageryFetch(url), /Unsupported curl imagery source/);
  }
});
test('fragments cover the exact canonical tile in north-first pixel order', () => {
  const plan = planImageryFragments(tile);
  assert.equal(plan.length, 64);
  assert.deepEqual(plan[0].bounds, [8.4375,47.63671875,8.61328125,47.8125]);
  assert.equal(plan.at(-1).bounds[2], tile.bounds.lonMax);
  assert.equal(plan.at(-1).bounds[1], tile.bounds.latMin);
  assert.ok(plan.every(p => p.size === 64 && new URL(p.url).hostname === 'gibs-a.earthdata.nasa.gov'));
  for (const size of [0, 31, 65, 256, NaN]) assert.throws(() => planImageryFragments(tile, size));
});
test('bounded offline downloader composes exact pixels without swapping latitude or longitude', async () => {
  let requests = 0;
  const bytes = await downloadImageryFragments(tile, { size: 128, fetch: async url => {
    const index = requests++;
    const data = new Uint8Array(128 * 128 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (index % 4) * 50; data[i + 1] = Math.floor(index / 4) * 50;
      data[i + 2] = 80; data[i + 3] = 255;
    }
    assert.equal(new URL(url).searchParams.get('WIDTH'), '128');
    return new Response(jpeg.encode({ width: 128, height: 128, data }, 95).data,
      { headers: { 'content-type': 'image/jpeg' } });
  } });
  assert.equal(requests, 16);
  const image = jpeg.decode(bytes, { useTArray: true });
  assert.equal(image.width, 512); assert.equal(image.height, 512);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const offset = ((y * 128 + 64) * 512 + x * 128 + 64) * 4;
    assert.ok(Math.abs(image.data[offset] - x * 50) < 4);
    assert.ok(Math.abs(image.data[offset + 1] - y * 50) < 4);
  }
});
test('fragment download fails closed on wrong content, dimensions and budgets', async () => {
  for (const fetch of [
    async () => new Response('not a jpeg'),
    async () => new Response('excess', { headers: { 'content-type':'image/jpeg', 'content-length':'65537' } }),
    async () => new Response(jpeg.encode({ width: 1, height: 1, data: new Uint8Array(4) }).data,
      { headers: { 'content-type':'image/jpeg' } }),
  ]) await assert.rejects(downloadImageryFragments(tile, { fetch }), /HTTP|budget|dimensions/);
});
