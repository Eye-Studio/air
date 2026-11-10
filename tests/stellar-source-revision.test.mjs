import {createHistoricalRadiometricV2Provider} from './helpers/historical-radiometric-provider.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreIllustrativeStellarSource } from './helpers/stellar-source-revision.mjs';

test('stellar historical inverse exactly restores raw factories, active passes and transport modules', { timeout: 60000 }, async () => {
  const { ray, manifest } = await loadRayTransport('glass');
  const runtime = createHistoricalRadiometricV2Provider(ray);
  const compare = (current, raw, label) => {
    assert.equal(restoreIllustrativeStellarSource(current), raw, label);
    assert.equal(restoreIllustrativeStellarSource(raw), raw, `${label}: raw unchanged`);
  };
  compare(runtime.createRayStarsWGSL(), ray.createRayStarsWGSL(), 'stars factory');
  const compositeParams = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, primarySkyDeferred: true };
  const compositeCapabilities = Object.freeze({ worldGeometry: true, primaryWater: false,
    clouds: false, primarySkyDeferred: true, stellarRadiometry: false });
  const composite = runtime.createAtmosphereCooperativeCompositePassWGSL(
    manifest.buildRayPassWGSL(runtime, 'atmosphere', compositeParams), compositeCapabilities);
  assert.ok(!composite.includes('cameraSunFade'));
  compare(composite, ray.createAtmosphereCooperativeCompositePassWGSL(
    manifest.buildRayPassWGSL(ray, 'atmosphere', compositeParams), compositeCapabilities), 'cooperative composite');
  assert.equal(compositeCapabilities.stellarRadiometry, false);
  for (const proPrimarySkyMiss of [false, true]) {
    for (const pointDiffuseSky of [false, true]) {
      const options = { proPrimarySkyMiss, pointDiffuseSky };
      compare(runtime.createRaySkyWGSL(options), ray.createRaySkyWGSL(options), JSON.stringify(options));
    }
  }
  for (const params of [
    { maxSpheres: 32 },
    { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: true },
    { maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false, lineLighting: false },
    { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false,
      globalRelief: true, reliefSourceCapability: 'overview-v1' },
  ]) {
    for (const pass of ['monolithic', ...manifest.PRO_RENDER_PASS_ORDER]) {
      compare(manifest.buildRayPassWGSL(runtime, pass, params),
        manifest.buildRayPassWGSL(ray, pass, params), `${JSON.stringify(params)}/${pass}`);
    }
    for (const role of ['Direct', 'Glass', 'Specular', 'Glossy']) {
      const build = manifest[`build${role}TransportWGSL`];
      const current = build(runtime, params), raw = build(ray, params);
      assert.deepEqual(Object.keys(current.files), Object.keys(raw.files));
      for (const file of Object.keys(raw.files))
        compare(current.files[file], raw.files[file], `${JSON.stringify(params)}/${file}`);
    }
  }
});
