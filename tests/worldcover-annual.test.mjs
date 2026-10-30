import test from 'node:test';
import assert from 'node:assert/strict';
import { annualTargets } from '../tools/cook-worldcover-annual-pack.mjs';
import { selectWorldcoverOverview, fillWorldcoverNodata, sampleWorldcoverWindow } from '../tools/cook-worldcover-tile.mjs';
import recipe from '../assets/world/imagery/esa-worldcover-2021/annual-v3/recipe.json' with { type: 'json' };
import manifest from '../assets/world/imagery/esa-worldcover-2021/annual-v3/preparation.json' with { type: 'json' };

test('coherent regional parents cover both sides, with pinned finer levels', () => {
  const targets = annualTargets(recipe);
  assert.equal(targets.length, 14); assert.equal(new Set(targets.map(t => t.key)).size, 14);
  assert.deepEqual(targets.map(t => t.key), manifest.tiles.map(t => t.key));
  assert.equal(targets.filter(t => t.zoom === 9).length, 8);
  assert.equal(targets.filter(t => t.zoom === 12).length, 2);
});
test('overview choice never selects a source coarser than target geographic texels', () => {
  const sizes = [12000, 6000, 3000, 1500, 750].map(width => ({ width, height: width }));
  for (const [zoom, expected] of [[12, 0], [11, 1], [10, 2], [9, 3], [8, 4]])
    assert.equal(selectWorldcoverOverview(sizes, 180 / 2 ** zoom / 512), expected);
  assert.throws(() => selectWorldcoverOverview([{ width: 6000, height: 3000 }], .001), /geometry/);
});
test('alternate year contributes only where primary coverage is missing', () => {
  assert.deepEqual(fillWorldcoverNodata([.2, .3, .4, 1], [.9, .8, .7, 1]), [.2, .3, .4, 1]);
  assert.deepEqual(fillWorldcoverNodata([0, 0, 0, 0], [.9, .8, .7, 1]), [.9, .8, .7, 1]);
  const mixed = fillWorldcoverNodata([.1, .2, .3, .5], [.4, .3, .2, .5]);
  for (const [i, expected] of [.3, .35, .4, .75].entries()) assert.ok(Math.abs(mixed[i] - expected) < 1e-12);
});
test('overview sampler uses actual grid dimensions rather than hardcoded12000 edge', () => {
  const raster = new Uint16Array([100, 200, 300, 0, 400, 500, 600, 0,
    700, 800, 900, 0, 1000, 1100, 1200, 0]);
  const color = sampleWorldcoverWindow({ raster, window: [0, 0, 2, 2],
    origin: [9, 47], resolution: [.5, -.5], sourceWidth: 2, sourceHeight: 2 }, 46, 10);
  for (const [a, b] of color.map((v, i) => [v, [.1, .11, .12, 1][i]])) assert.ok(Math.abs(a - b) < 1e-12);
});
