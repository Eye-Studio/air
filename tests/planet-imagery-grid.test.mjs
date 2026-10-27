import test from 'node:test';
import assert from 'node:assert/strict';
import { planetImageryTileAt } from '../engine/world/planet-imagery-grid.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';
import { planPlanetDetail } from '../engine/world/detail-imagery-plan.mjs';

test('planet grid covers both hemispheres, poles and seam at coarse and fine levels', () => {
  for (const zoom of [0, 7, 8, 12, 14, 15, 18, 20]) {
    for (const latitude of [-90, -85, -33.8, 0, 46.5, 85, 90]) {
      for (const longitude of [-180, -76, 9.5, 139.76, 180, 540, 1e16]) {
        const tile = planetImageryTileAt(latitude, longitude, zoom);
        const rows = 2 ** zoom;
        assert.ok(tile.x >= 0 && tile.x < 2 * rows);
        assert.ok(tile.y >= 0 && tile.y < rows);
        assert.ok(tile.bounds.latMin <= latitude && tile.bounds.latMax >= latitude);
        assert.equal(tile.key, `imagery/${zoom}/${tile.x}/${tile.y}`);
        assert.deepEqual(tile, planetImageryTileAt(latitude, longitude % 360, zoom));
      }
    }
    assert.deepEqual(planetImageryTileAt(0, -180, zoom), planetImageryTileAt(0, 180, zoom));
    assert.equal(planetImageryTileAt(90, 0, zoom).y, 0);
    assert.equal(planetImageryTileAt(-90, 0, zoom).y, 2 ** zoom - 1);
  }
});

test('provider output keeps existing WorldCover addresses and provider zoom limits', () => {
  for (let zoom = 8; zoom <= 14; zoom++) {
    for (const [lat, lon] of [[46.5, 9.5], [35.68, 139.76], [-33.8, 151.2], [-90, 180], [90, -180]]) {
      assert.deepEqual(worldcoverOutputTileAt(lat, lon, zoom), planetImageryTileAt(lat, lon, zoom));
    }
  }
  assert.throws(() => worldcoverOutputTileAt(46.5, 9.5, 15), RangeError);
  assert.throws(() => worldcoverOutputTileAt(46.5, 9.5, 7), RangeError);
});

test('same planetary residency planner admits fine photos and polar provider data without extra geometry', () => {
  for (const [latitude, longitude] of [[46.5, 9.5], [85, -100], [-85, 100], [-33.8, 151.2]]) {
    const tiles = [14, 18].map(zoom => {
      const tile = planetImageryTileAt(latitude, longitude, zoom);
      return { latitude, longitude, zoom, key: tile.key,
        file: `tiles/${zoom}/${tile.x}/${tile.y}.png` };
    });
    const parentPlan = { key: 'global-parent' };
    const plan = planPlanetDetail(parentPlan, { latitude, longitude, height: 100 }, { tiles });
    assert.equal(plan.parentPlan, parentPlan);
    assert.equal(plan.width, 1024);
    assert.equal(plan.height, 1024);
    assert.equal(plan.zoom, 18);
    assert.deepEqual(plan.tiles.map(item => item.tile.zoom), [14, 18]);
    assert.ok(plan.tiles.length <= 8);
  }
});

test('planet grid rejects invalid addressing instead of inventing source availability', () => {
  for (const args of [[NaN, 0, 12], [0, Infinity, 12], [0, 0, '12']]) {
    assert.throws(() => planetImageryTileAt(...args), TypeError);
  }
  for (const args of [[91, 0, 12], [-91, 0, 12], [0, 0, -1], [0, 0, 21], [0, 0, 1.5]]) {
    assert.throws(() => planetImageryTileAt(...args), RangeError);
  }
});
