import test from 'node:test';
import assert from 'node:assert/strict';
import { planDetailImageryParents } from '../engine/world/detail-imagery-demand.mjs';
import { planetImageryTileAt } from '../engine/world/planet-imagery-grid.mjs';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';

function fixture(latitude, longitude, zoom = 12) {
  const tile = planetImageryTileAt(latitude, longitude, zoom), step = 180 / 2 ** zoom;
  return { view: { latitude, longitude, height: 4500 },
    plan: { zoom, tiles: [{ tile }], bounds: { latMin: latitude - step, latMax: latitude + step,
      lonMin: longitude - step, lonMax: longitude + step } } };
}

test('whole-planet coarse photographs cover atlas bounds, not just the camera center', () => {
  for (const lat of [-50, -20, 0, 27.9881, 55.74, 75]) {
    for (const lon of [-179.999, -120, -3, 0, 86.925, 139.76, 179.999]) {
      const { plan, view } = fixture(lat, lon), parents = planDetailImageryParents(plan, view);
      assert.ok(parents.length >= 1 && parents.length <= 4);
      assert.ok(parents.every(item => item.zoom <= plan.zoom - 2));
      assert.equal(new Set(parents.map(item => item.tile.key)).size, parents.length);
      for (const fy of [.001, .25, .5, .75, .999]) for (const fx of [.001, .25, .5, .75, .999]) {
        const latitude = plan.bounds.latMin + fy * (plan.bounds.latMax - plan.bounds.latMin);
        const longitude = plan.bounds.lonMin + fx * (plan.bounds.lonMax - plan.bounds.lonMin);
        const tile = planetImageryTileAt(latitude, longitude, parents[0].zoom);
        assert.ok(parents.some(item => item.tile.key === tile.key), `uncovered ${latitude}/${longitude}`);
      }
    }
  }
});

test('photographic parents remain canonical across the date seam', () => {
  const { plan, view } = fixture(10, 179.999), parents = planDetailImageryParents(plan, view);
  assert.ok(parents.some(item => item.tile.x === 0));
  assert.ok(parents.some(item => item.tile.x === 2 ** (item.zoom + 1) - 1));
  assert.ok(parents.every(item => item.longitude >= -180 && item.longitude < 180));
});

test('parent demand never exceeds atlas budget or invents coverage outside the provider', () => {
  const { plan, view } = fixture(27.9881, 86.925);
  const requested = planDetailImageryParents(plan, view);
  const retained = { ...plan, tiles: [...plan.tiles, ...requested] };
  assert.deepEqual(planDetailImageryParents(retained, view), [], 'existing parents are reused');
  assert.deepEqual(planDetailImageryParents({ ...plan, tiles: Array(8).fill(plan.tiles[0]) }, view), []);
  assert.deepEqual(planDetailImageryParents(fixture(0, 0, 8).plan, view), []);
  for (const lat of [-60, 83, 89]) {
    const f = fixture(lat, 0);
    assert.deepEqual(planDetailImageryParents(f.plan, f.view), [], 'NASA remains beyond actual WorldCover coverage');
  }
  assert.throws(() => planDetailImageryParents({ ...plan, tiles: Array(9).fill(plan.tiles[0]) }, view));
});

test('real coarse layer fills fine nodata without overwriting a valid finer photograph', () => {
  const bounds = { latMin: 10, latMax: 11, lonMin: 20, lonMax: 21 };
  const nasa = { width: 2, height: 1, bounds, data: new Uint8ClampedArray([1, 2, 3, 255, 1, 2, 3, 255]) };
  const coarse = { width: 2, height: 1, bounds, data: new Uint8ClampedArray([90, 100, 110, 255, 90, 100, 110, 255]) };
  const fine = { width: 2, height: 1, bounds, data: new Uint8ClampedArray([210, 180, 150, 255, 0, 0, 0, 0]) };
  const output = composeGeographicImagery({ width: 2, height: 1, bounds, parents: [nasa],
    details: [coarse, fine], edgeFeatherTexels: 0 });
  assert.deepEqual([...output], [210, 180, 150, 255, 90, 100, 110, 255]);
});
