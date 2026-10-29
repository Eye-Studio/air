import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAerialQuadFixture } from '../tools/aerial-quad-fixture.mjs';

test('rejected masked-quad variant has no game admission or extra default pipeline', () => {
  for (const path of ['index.html', 'env/browser/app.js', 'rhi/webgpu.js',
    'rhi/webgpu-pro-pipelines.js', 'rhi/webgpu-frame-targets.js', 'shaders/webgpu/ray-pass-manifest.js']) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /ray-aerial-quad|EngineAerialQuad|atmosphereQuad|prepareAerialQuad|setAerialQuadEnabled/);
  }
});

test('isolated fixture still reconstructs the exact tested candidate without game hooks', async () => {
  const fixture = await buildAerialQuadFixture();
  assert.doesNotMatch(fixture.baseline, /aerialQuadDepth|aerialQuadRescaleLayer/);
  assert.match(fixture.candidate, /aerialQuadRescaleLayer/);
  assert.equal((fixture.candidate.match(/ownLayer = integrateAtmosphereToResolvedSurface\(/g) || []).length, 1);
  assert.match(fixture.candidate, /workgroupBarrier/);
});
