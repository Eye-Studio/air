// Retained counter work only: no timestamp, occupancy or speedup interpretation.
import { analyzeReliefCounters } from './analyze-relief-counters.mjs';
import { analyzeSolarReliefCounters, analyzeSolarScopeCounters } from './specular-solar-relief-counters.mjs';

export function analyzeReliefTileWork({ expand, solar, scopes, width, height, tiles }) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)
      || width * height > 16_777_216) throw Error('Bounded integer frame dimensions required');
  for (const bytes of [expand, solar, scopes]) {
    if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
        || bytes.length !== width * height * 8) throw Error('Exact nonshared Buffer extent required');
  }
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > 4096) {
    throw Error('Dense bounded tile array required');
  }
  const rectangles = [];
  let area = 0;
  for (let i = 0; i < tiles.length; i++) {
    if (!Object.hasOwn(tiles, i)) throw Error('Dense tile array required');
    const tile = tiles[i];
    if (!tile || typeof tile !== 'object' || Array.isArray(tile)
        || !['x', 'y', 'width', 'height'].every(key => Object.hasOwn(tile, key)
          && Number.isSafeInteger(tile[key]))
        || tile.x < 0 || tile.y < 0 || tile.width < 1 || tile.height < 1
        || tile.x > width || tile.y > height
        || tile.width > width - tile.x || tile.height > height - tile.y
        || tile.width * tile.height > 65_536) throw Error('Invalid bounded tile rectangle');
    const copy = structuredClone(tile);
    for (const prior of rectangles) {
      if (copy.x < prior.x + prior.width && prior.x < copy.x + copy.width
          && copy.y < prior.y + prior.height && prior.y < copy.y + copy.height) {
        throw Error('Overlapping tile rectangles');
      }
    }
    area += copy.width * copy.height;
    rectangles.push(copy);
  }
  if (area !== width * height) throw Error('Tile coverage has gaps');
  const analyze = (e, s, c, w, h) => ({
    expand: analyzeReliefCounters(e, w, h),
    solar: analyzeSolarReliefCounters(s, w, h),
    scopes: analyzeSolarScopeCounters(c, w, h, s),
  });
  const full = analyze(expand, solar, scopes, width, height);
  const crop = (bytes, tile) => {
    const result = Buffer.alloc(tile.width * tile.height * 8);
    for (let row = 0; row < tile.height; row++) {
      const start = ((tile.y + row) * width + tile.x) * 8;
      bytes.copy(result, row * tile.width * 8, start, start + tile.width * 8);
    }
    return result;
  };
  const rows = rectangles.map((tile, tileIndex) => ({ tileIndex, tile,
    ...analyze(crop(expand, tile), crop(solar, tile), crop(scopes, tile), tile.width, tile.height),
  }));
  const total = select => rows.reduce((sum, row) => sum + select(row), 0);
  const reconcile = (select, expected) => {
    if (total(select) !== expected) throw Error('Tile/full counter total mismatch');
  };
  for (const key of ['totalSteps', 'totalRetries']) reconcile(r => r.expand[key], full.expand[key]);
  reconcile(r => r.expand.rootCalls.rays, full.expand.rootCalls.rays);
  for (const key of ['totalSteps', 'rootCalls']) reconcile(r => r.solar[key], full.solar[key]);
  for (let i = 0; i < 4; i++) reconcile(r => r.scopes.totals[i], full.scopes.totals[i]);
  return { full, tiles: rows, performanceAccepted: false,
    limits: 'Retained counter work, not timing, hardware occupancy, causal attribution or FPS evidence.' };
}
