import test from 'node:test';
import assert from 'node:assert/strict';
import { planDetailImageryDemand } from '../engine/world/detail-imagery-demand.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';
import { planetImageryTileAt } from '../engine/world/planet-imagery-grid.mjs';
import { selectImageryProvider } from '../engine/world/imagery-provider-policy.mjs';

test('arbitrary coordinates create canonical demand without a prepared catalog', () => {
  for (const [latitude, longitude] of [[46.5, 9.5], [35.68, 139.76], [-33.8, 151.2], [-12, -76]]) {
    const plan = planDetailImageryDemand({ latitude, longitude, height: 4500 });
    assert.equal(plan.zoom, 12); assert.equal(plan.tiles.length, 1);
    assert.equal(plan.tiles[0].tile.key, worldcoverOutputTileAt(latitude, longitude, 12).key);
  }
});

test('half-open footprint boundaries do not demand spurious neighbors', () => {
  const tile = worldcoverOutputTileAt(35.68, 139.76, 12);
  const plan = planDetailImageryDemand({ latitude: 35.68, longitude: 139.76,
    height: 4500, footprintBounds: tile.bounds });
  assert.equal(plan.zoom, 12); assert.deepEqual(plan.tiles.map(x => x.tile.key), [tile.key]);
});

test('visible demand coarsens until at most eight tiles cover the footprint', () => {
  const plan = planDetailImageryDemand({ latitude: 46.5, longitude: 9.5, height: 4500,
    footprintBounds: { latMin: 46.481, latMax: 46.552, lonMin: 9.446, lonMax: 9.582 } });
  assert.ok(plan.tiles.length <= 8); assert.equal(plan.zoom, 11);
  assert.ok(plan.tiles.every(x => x.tile.bounds.latMin >= -60 && x.tile.bounds.latMax <= 83));
});

test('date line demand includes both canonical sides and equivalent longitude has identical key', () => {
  const view = { latitude: 0, longitude: 180, height: 4500,
    footprintBounds: { latMin: -.01, latMax: .01, lonMin: 179.98, lonMax: 180.02 } };
  const plan = planDetailImageryDemand(view);
  assert.equal(plan.tiles.length, 4);
  assert.ok(plan.tiles.some(x => x.tile.x === 0));
  assert.ok(plan.tiles.some(x => x.tile.x === 8191));
  assert.equal(plan.key, planDetailImageryDemand({ ...view, longitude: -180,
    footprintBounds: { ...view.footprintBounds, lonMin: -180.02, lonMax: -179.98 } }).key);
});

test('source gaps, poles, orbit and unbounded footprints retain the planetary parent', () => {
  for (const latitude of [-90, -60, 83, 90]) assert.equal(planDetailImageryDemand({ latitude, longitude: 10, height: 500 }), null);
  assert.equal(planDetailImageryDemand({ latitude: 1, longitude: 10, height: 200000 }), null);
  assert.equal(planDetailImageryDemand({ latitude: 1, longitude: 10, height: 500,
    footprintBounds: { latMin: -10, latMax: 10, lonMin: -180, lonMax: 180 } }), null);
});

test('invalid geographic inputs fail explicitly', () => {
  for (const view of [{ latitude: NaN, longitude: 0 }, { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: Infinity }, { latitude: 0, longitude: 0,
      footprintBounds: { latMin: 1, latMax: 0, lonMin: 1, lonMax: 2 } }]) {
    assert.throws(() => planDetailImageryDemand({ height: 500, ...view }));
  }
});

const swissView = { latitude: 46.948, longitude: 7.4474, height: 500, metresPerPixel: 1 };
const swissProvider = selectImageryProvider(swissView);

test('Swiss real coordinates use actual spherical output posting and provider zoom limits', () => {
  assert.equal(swissProvider.id, 'swissimage-v1');
  for (const [metresPerPixel, expectedZoom] of [[7, 13], [2, 15], [1, 16], [.2, 18], [.1, 18]]) {
    const plan = planDetailImageryDemand({ ...swissView, provider: swissProvider, metresPerPixel });
    assert.equal(plan.zoom, expectedZoom);
    assert.deepEqual(plan.tiles[0].tile, planetImageryTileAt(swissView.latitude, swissView.longitude, expectedZoom));
    const northPosting = Math.PI * 6371000 / (2 ** plan.zoom * 512);
    if (expectedZoom < 18) assert.ok(northPosting <= metresPerPixel);
    else assert.ok(northPosting > .1, 'zoom 18 does not deliver nominal 0.1m source detail');
  }
  assert.equal(planDetailImageryDemand({ ...swissView, provider: swissProvider, maximumZoom: 15 }).zoom, 15);
  assert.equal(planDetailImageryDemand({ ...swissView, provider: swissProvider, maximumZoom: 20 }).zoom, 16);
  assert.equal(planDetailImageryDemand({ ...swissView, provider: swissProvider, metresPerPixel: undefined }).zoom, 18);
});

test('Swiss full footprints coarsen within budget or retain parent at minimum zoom', () => {
  const footprintBounds = { latMin: 46.94, latMax: 46.96, lonMin: 7.44, lonMax: 7.46 };
  for (const maxTiles of [1, 2, 4, 8]) {
    const plan = planDetailImageryDemand({ ...swissView, provider: swissProvider, footprintBounds, maxTiles });
    assert.ok(plan);
    assert.ok(plan.tiles.length <= maxTiles);
    assert.ok(plan.zoom >= 12 && plan.zoom <= 16);
    assert.ok(Math.min(...plan.tiles.map(x => x.tile.bounds.latMin)) <= footprintBounds.latMin);
    assert.ok(Math.max(...plan.tiles.map(x => x.tile.bounds.latMax)) >= footprintBounds.latMax);
    assert.ok(Math.min(...plan.tiles.map(x => x.tile.bounds.lonMin)) <= footprintBounds.lonMin);
    assert.ok(Math.max(...plan.tiles.map(x => x.tile.bounds.lonMax)) >= footprintBounds.lonMax);
  }
  assert.equal(planDetailImageryDemand({ ...swissView, provider: swissProvider,
    footprintBounds: { latMin: 46, latMax: 47, lonMin: 7, lonMax: 8 } }), null);
});

test('Swiss bbox admits discovery, not guaranteed full tile coverage', () => {
  assert.equal(planDetailImageryDemand({ ...swissView, provider: swissProvider, longitude: 139.76 }), null);
  assert.equal(planDetailImageryDemand({ ...swissView, provider: swissProvider, latitude: 48 }), null);
  const view = { ...swissView, provider: swissProvider, latitude: 45.7, longitude: 5.8, maximumZoom: 12 };
  const plan = planDetailImageryDemand(view);
  assert.ok(plan);
  assert.ok(plan.tiles[0].tile.bounds.latMin < swissProvider.candidateBounds.latMin);
  assert.equal(plan.key, planDetailImageryDemand({ ...view, longitude: 365.8 }).key);
});

test('explicit WorldCover preserves legacy altitude caps, keys and date seam', () => {
  const provider = selectImageryProvider({ latitude: 0, longitude: 180, metresPerPixel: 10 });
  for (const [height, zoom] of [[0, 14], [1000, 14], [1001, 13], [3000, 13],
    [3001, 12], [7000, 12], [7001, 11], [20000, 11]]) {
    const view = { latitude: 35.68, longitude: 139.76, height };
    const legacy = planDetailImageryDemand(view);
    assert.equal(legacy.zoom, zoom);
    assert.deepEqual(planDetailImageryDemand({ ...view, provider, metresPerPixel: .1 }), legacy);
  }
  const seam = { latitude: 0, longitude: 180, height: 4500,
    footprintBounds: { latMin: -.01, latMax: .01, lonMin: 179.98, lonMax: 180.02 } };
  assert.deepEqual(planDetailImageryDemand({ ...seam, provider }), planDetailImageryDemand(seam));
  assert.equal(planDetailImageryDemand({ ...seam, provider, latitude: 90, footprintBounds: undefined }), null);
});

test('invalid provider demand budgets and footprints fail explicitly', () => {
  for (const maxTiles of [0, -1, 1.5, Infinity]) {
    assert.throws(() => planDetailImageryDemand({ ...swissView, provider: swissProvider, maxTiles }), RangeError);
  }
  for (const metresPerPixel of [0, -1, NaN, Infinity]) {
    assert.throws(() => planDetailImageryDemand({ ...swissView, provider: swissProvider, metresPerPixel }), RangeError);
  }
});
