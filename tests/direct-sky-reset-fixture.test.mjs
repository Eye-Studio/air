import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildMaskedSkyResetGraph, skyResetPoison } from '../tools/helpers/direct-sky-reset-fixture.mjs';

test('full-graph poison preserves pending state1 in every stale slot with NaN coordinates', () => {
  const words = skyResetPoison(464 * 3);
  for (let record = 0; record < 3; record++) for (let word = 0; word < 116; word++) {
    const state = word >= 19 && (word - 19) % 8 === 0;
    assert.equal(words[record * 116 + word], state ? 1 : 0x7fc01234);
  }
  for (const size of [0, 463, 465, NaN]) assert.throws(() => skyResetPoison(size));
});
test('fixture builds guarded OFF graph from independent canonical reconstruction', async () => {
  const h = await loadRayTransport('direct');
  const base = h.manifest.buildDirectTransportWGSL(h.ray, {maxSpheres:32,
    worldGeometry:true,globalRelief:true,orbitalGeometry:false,primaryWater:false,
    lineLighting:true,cloudTransport:false,proPrimarySkyMiss:true});
  const before = JSON.stringify(base), result = buildMaskedSkyResetGraph(h, base);
  assert.equal(JSON.stringify(base), before);
  assert.equal(result.manifest.skyQueryInitialization.expectedMaskGuard, true);
  assert.equal(result.manifest.skyQueryInitialization.resetQueries, false);
  assert.equal(result.manifest.bytesPerPixel, 464);
});
