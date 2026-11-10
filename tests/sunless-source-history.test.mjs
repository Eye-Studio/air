import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createHistoricalRgbProvider } from './helpers/historical-rgb-provider.mjs';
import { restorePreSunlessHostSource, restorePreSunlessAtmosphereWGSL } from './helpers/sunless-source-history.mjs';

test('reviewed host source reversals reject unrelated edits and accept Git newline conversion', async () => {
  for (const path of ['native/tools/assemble-shaders.mjs', 'env/browser/modules.mjs',
    'tests/helpers/ray-transport.mjs', 'shaders/webgpu/ray-pass-manifest.js']) {
    const source = await readFile(new URL('../' + path, import.meta.url), 'utf8');
    const old = restorePreSunlessHostSource(source);
    assert.notEqual(old, source.replaceAll('\r\n', '\n'));
    assert.equal(restorePreSunlessHostSource(source.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')), old);
    assert.throws(() => restorePreSunlessHostSource(source + '\n// unrelated drift'), /Unreviewed/);
  }
});

test('historical RGB integrals remain exact without claiming old GPU execution for new policy', async () => {
  const h = await loadRayTransport('direct');
  const before = createHistoricalRgbProvider(h), after = h.manifest.createRuntimeRaySourceProvider(h.ray);
  for (const pointDiffuseSky of [false, true]) {
    const current = after.createRayAtmosphereWGSL({ pointDiffuseSky });
    assert.equal(restorePreSunlessAtmosphereWGSL(current), before.createRayAtmosphereWGSL({ pointDiffuseSky }));
    assert.throws(() => restorePreSunlessAtmosphereWGSL(current.replace('var odSun = -1.0;', 'var odSun = -2.0;')), /Unreviewed/);
  }
});
