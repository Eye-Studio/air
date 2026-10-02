import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePngRgbaBytes, createTileStore, loadEngineApis } from '../tools/cook-terrain-patch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const region = join(root, 'assets/world/terrain/regions/earth-spawn');
function api(name) {
  const context = vm.createContext({ window: {}, Uint8Array, AbortController });
  vm.runInContext(readFileSync(join(root, `engine/terrain/${name}.js`), 'utf8'), context);
  return context.window;
}

test('shared sampler/residency consumes SHA-checked permanent real DEM tiles', {
  skip: !existsSync(join(region, 'region.json')) && 'permanent regional asset pack not installed',
}, async () => {
  const manifest = JSON.parse(readFileSync(join(region, 'region.json'), 'utf8'));
  let loads = 0;
  const cache = api('tile-residency').EngineTerrainTileResidency.create({
    maxBytes: 4 * 256 * 256 * 4,
    loadTile: async ({ z, x, y }) => {
      loads++;
      const key = `${z}/${x}/${y}.png`;
      const encoded = readFileSync(join(region, key));
      assert.equal(createHash('sha256').update(encoded).digest('hex'), manifest.tiles[key]?.sha256);
      const decoded = decodePngRgbaBytes(encoded);
      return { width: decoded.width, height: decoded.height, channels: decoded.channels, data: decoded.bytes };
    },
  });
  const sampler = api('terrarium-sampler').EngineTerrariumSampler.create({ getTile: cache.get, zoom: 14 });
  const { world, terrain } = loadEngineApis(root);
  const store = createTileStore(region, terrain);
  for (const { lat, lon } of [{ lat: 23, lon: 0 }, { lat: 23.001, lon: 0.001 }, { lat: 22.999, lon: -0.001 }]) {
    const expected = terrain.sampleHeightBilinear(lat, lon, 14,
      (x, y, px, py) => store.readPixel(14, x, y, px, py), world);
    const height = await sampler.sample({ lat, lon });
    assert.ok(Math.abs(height - expected) < 1e-7, `${height} vs existing cooker ${expected}`);
  }
  const before = loads;
  const height = await sampler.sample({ lat: 23, lon: 0 });
  assert.ok(Number.isFinite(height));
  assert.equal(loads, before, 'repeat camera sample stays resident');
  assert.ok(cache.stats().bytes <= cache.stats().maxBytes);
  cache.dispose();
});
