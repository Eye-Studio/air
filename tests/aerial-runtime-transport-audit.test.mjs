import test from 'node:test';
import assert from 'node:assert/strict';
import { loadHeadlessRhiHost } from '../tools/helpers/headless-rhi-host.mjs';

const host = await loadHeadlessRhiHost({ gpu: {
  requestAdapter() { throw Error('Source audit must not request GPU'); },
  getPreferredCanvasFormat() { return 'bgra8unorm'; },
} });
const { EngineRayPassManifest: manifest, EngineAerialField: field,
  EngineWgslModuleSelector: selector, EngineShaderChunks: chunks } = host.window;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  primarySkyDeferred: false, pruneStageFunctions: false, globalRelief: true,
  cloudTransport: false, lineLighting: true };

test('legacy aerial storage is scalar opacity and must not silently admit runtime RGB transport', () => {
  const source = manifest.buildRayPassWGSL(chunks.webgpuRay, 'atmosphere', params);
  const built = field.build(source);
  const producer = selector.functionRange(built.producer, 'aerialFieldMain').text;
  assert.match(producer, /textureStore\(aerialField, coord, atmosphereLayer\)/);
  assert.match(built.producer, /aerialField: texture_storage_2d<rgba32float, write>/);
  assert.match(selector.functionRange(built.resolve, 'aerialFieldRescaleLayer').text,
    /leaderLayer\.a/);

  const runtime = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(chunks.webgpuRay), 'atmosphere', params);
  assert.notEqual(runtime, source);
  const effects = selector.functionRange(runtime, 'applyProEffectsAtmos').text;
  assert.match(effects, /var atmosphereLayer: AtmosphereTransport/);
  assert.match(effects, /color \* atmosphereLayer\.transmission \+ atmosphereLayer\.scatter/);
  assert.throws(() => field.build(runtime), /canonical unpruned ordinary dry-world atmosphere/);
});
