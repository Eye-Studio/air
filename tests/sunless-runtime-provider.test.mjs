import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createHistoricalRgbProvider } from './helpers/historical-rgb-provider.mjs';
import { useSunlessAtmosphere, registerSunlessAtmosphere } from '../shaders/webgpu/sunless-atmosphere.mjs';

test('ordinary shared provider matches the qualified transformation and preserves cooperative APIs', async () => {
  const h = await loadRayTransport('direct');
  const old = createHistoricalRgbProvider(h), ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
  for (const pointDiffuseSky of [false, true]) {
    assert.equal(ray.createRayAtmosphereWGSL({ pointDiffuseSky }),
      useSunlessAtmosphere(old.createRayAtmosphereWGSL({ pointDiffuseSky }), h.builder.functionRange));
  }
  assert.equal(ray.atmosphereSourceDemandRevision, 'zero-source-v1');
  assert.equal(ray.createAtmosphereCooperativeEntryWGSL, old.createAtmosphereCooperativeEntryWGSL);
  assert.equal(ray.createAtmosphereQuadratureWGSL, old.createAtmosphereQuadratureWGSL);
  assert.throws(() => h.window.EngineSunlessAtmosphere.createProvider(ray), /already applied/);
  assert.throws(() => registerSunlessAtmosphere(h.window), /already registered/);
});

test('browser and native register exactly one shared source policy before rendering', async () => {
  for (const [path, host] of [['env/browser/modules.mjs', 'window'], ['native/tools/assemble-shaders.mjs', 'ctx.window']]) {
    const source = await readFile(new URL('../' + path, import.meta.url), 'utf8');
    assert.equal(source.split(`registerSunlessAtmosphere(${host});`).length, 2);
    assert.match(source, /from ['"]\.\.\/\.\.\/shaders\/webgpu\/sunless-atmosphere\.mjs['"]/);
  }
});
