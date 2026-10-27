import test from 'node:test';
import assert from 'node:assert/strict';
import { planDetailImageryDemand } from '../engine/world/detail-imagery-demand.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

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
