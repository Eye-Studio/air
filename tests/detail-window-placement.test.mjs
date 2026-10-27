import test from 'node:test';
import assert from 'node:assert/strict';
import annual from '../assets/world/imagery/esa-worldcover-2021/annual-v2/preparation.json' with { type: 'json' };
import { planPlanetDetail } from '../engine/world/detail-imagery-plan.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';

function entry(latitude, longitude, zoom) {
  const tile = worldcoverOutputTileAt(latitude, longitude, zoom);
  return { latitude, longitude, zoom, key: tile.key,
    file: `tiles/${zoom}/${tile.x}/${tile.y}.png` };
}

function assertBudget(plan) {
  assert.ok(plan, 'prepared coverage must produce a plan');
  assert.equal(plan.width, 1024);
  assert.equal(plan.height, 1024);
  assert.ok(plan.tiles.length >= 1 && plan.tiles.length <= 8);
  assert.equal(new Set(plan.tiles.map(item => item.tile.key)).size, plan.tiles.length);
  const { latMin, latMax, lonMin, lonMax } = plan.bounds;
  assert.ok([latMin, latMax, lonMin, lonMax].every(Number.isFinite));
  assert.ok(latMin >= -90 && latMax <= 90 && latMin < latMax);
  assert.ok(lonMin >= -180 && lonMax <= 360 && lonMin < lonMax,
    'unwrapped bounds must remain within the RHI longitude range');
  const extent = 360 / 2 ** plan.zoom;
  assert.equal(latMax - latMin, extent);
  assert.equal(lonMax - lonMin, extent);
}

function assertCovers(plan, footprint) {
  assert.ok(plan.bounds.latMin <= footprint.latMin, 'south edge covered');
  assert.ok(plan.bounds.latMax >= footprint.latMax, 'north edge covered');
  // Shift the whole interval, never its endpoints independently at the seam.
  const shift = 360 * Math.round(((plan.bounds.lonMin + plan.bounds.lonMax)
    - (footprint.lonMin + footprint.lonMax)) / 720);
  assert.ok(plan.bounds.lonMin <= footprint.lonMin + shift, 'west edge covered');
  assert.ok(plan.bounds.lonMax >= footprint.lonMax + shift, 'east edge covered');
}

test('annual-v2 real footprint selects zoom11 and retains the zoom12 fine tile', () => {
  const latitude = 46.51611328125;
  const longitude = 9.51416015625;
  const parent = imageryWindowAt(latitude, longitude, 7);
  const footprintBounds = {
    latMin: 46.48102018453496,
    latMax: 46.551170162547805,
    lonMin: 9.446559776854315,
    lonMax: 9.581760535645685,
  };
  assert.ok(annual.tiles.some(tile => tile.key === 'imagery/12/4312/989'));
  assert.ok(footprintBounds.lonMax - footprintBounds.lonMin > 360 / 2 ** 12,
    'zoom12 cannot cover this footprint even with ideal placement');
  const plan = planPlanetDetail(parent,
    { latitude, longitude, height: 4500, footprintBounds }, annual);
  assertBudget(plan);
  assert.equal(plan.zoom, 11, 'tile-edge alignment previously fell back to zoom10');
  assertCovers(plan, footprintBounds);
  assert.equal(plan.parentPlan, parent);
  assert.ok(plan.tiles.some(item => item.tile.key === 'imagery/12/4312/989'),
    'fine prepared imagery must survive the placement decision');
});

for (const axis of ['latitude', 'longitude']) {
  test(`quarter-tile ${axis} buckets reuse tiny movement but advance at the next bucket`, () => {
    const zoom = 11;
    const step = 180 / 2 ** zoom;
    const bucket = step / 4;
    // Halfway inside a quarter-tile bucket, not on a quantization boundary.
    const view = { latitude: 90 - (800 + 0.375) * step,
      longitude: -180 + (2200 + 0.375) * step, height: 4500 };
    const parent = imageryWindowAt(view.latitude, view.longitude, 7);
    const catalog = { tiles: [entry(view.latitude, view.longitude, zoom)] };
    const initial = planPlanetDetail(parent, view, catalog);
    assertBudget(initial);
    assert.equal(initial.zoom, zoom);
    for (const direction of [-1, 1]) {
      const nearby = planPlanetDetail(parent,
        { ...view, [axis]: view[axis] + direction * bucket / 100 }, catalog);
      assertBudget(nearby);
      assert.equal(nearby.key, initial.key);
      assert.deepEqual(nearby.bounds, initial.bounds);
      assert.deepEqual(nearby.tiles, initial.tiles);
    }
    const next = planPlanetDetail(parent,
      { ...view, [axis]: view[axis] + bucket * 0.6 }, catalog);
    assertBudget(next);
    assert.equal(next.zoom, zoom);
    assert.notEqual(next.key, initial.key, 'sub-tile bucket crossing must change residency');
    const lowerEdge = axis === 'latitude' ? 'latMin' : 'lonMin';
    assert.equal(next.bounds[lowerEdge] - initial.bounds[lowerEdge], bucket);
  });
}

for (const longitude of [-180, 180]) {
  test(`dateline footprint at ${longitude} wraps both prepared sides within RHI bounds`, () => {
    const parent = imageryWindowAt(0, longitude, 7);
    const catalog = { tiles: [entry(0, -179.95, 8), entry(0, 179.95, 8)] };
    const footprintBounds = { latMin: -0.1, latMax: 0.1,
      lonMin: longitude - 0.2, lonMax: longitude + 0.2 };
    const view = { latitude: 0, longitude, height: 4500, footprintBounds };
    const plan = planPlanetDetail(parent, view, catalog);
    assertBudget(plan);
    assert.equal(plan.zoom, 8);
    assertCovers(plan, footprintBounds);
    assert.ok(plan.bounds.lonMin < 180 && plan.bounds.lonMax > 180,
      'the window must actually cross the dateline');
    assert.deepEqual(new Set(plan.tiles.map(item => item.tile.key)),
      new Set(catalog.tiles.map(tile => tile.key)));
    const equivalent = planPlanetDetail(parent, { ...view, longitude: longitude + 360,
      footprintBounds: { ...footprintBounds,
        lonMin: footprintBounds.lonMin + 360, lonMax: footprintBounds.lonMax + 360 } }, catalog);
    assertBudget(equivalent);
    assert.equal(equivalent.key, plan.key);
    assert.deepEqual(equivalent.bounds, plan.bounds);
  });
}

for (const latitude of [-90, 90]) {
  test(`polar placement clamps at ${latitude} without losing footprint coverage`, () => {
    // Synthetic output addresses test geometry, not WorldCover source availability.
    const parent = imageryWindowAt(latitude, 30, 7);
    const catalog = { tiles: [entry(latitude, 30, 8)] };
    const footprintBounds = { latMin: latitude < 0 ? -90 : 89.8,
      latMax: latitude < 0 ? -89.8 : 90, lonMin: 29.9, lonMax: 30.1 };
    for (const interest of [{ latitude },
      { latitude: latitude - Math.sign(latitude) * 0.01 },
      { latitude, footprintBounds }]) {
      const plan = planPlanetDetail(parent,
        { longitude: 30, height: 4500, ...interest }, catalog);
      assertBudget(plan);
      assert.equal(plan.zoom, 8);
      assert.equal(latitude < 0 ? plan.bounds.latMin : plan.bounds.latMax, latitude);
      assertCovers(plan, footprintBounds);
      assert.equal(plan.tiles[0].tile.key, catalog.tiles[0].key);
    }
  });
}
